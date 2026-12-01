/**
 * Backfills tweet metadata from the raw X API responses in raw/.
 *
 * Usage: bun run db:backfill [--dry-run]
 *
 * Why this exists: the table was seeded with ids only, and the incrementaly
 * fetched rows stored a single "@author:body" string. The rich metadata was
 * captured in raw/ but never written to the database, so most of the 27k rows
 * have nothing searchable. This replays those captures — no X API calls.
 *
 * Only columns that are enrichments are written. `created_at` is deliberately
 * left untouched: it encodes the order the user liked the tweets, which is the
 * feed's default sort.
 */
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"

import { neon } from "@neondatabase/serverless"
import { config } from "dotenv"

config({ path: join(process.cwd(), ".env.local") })

const BATCH_SIZE = 250

export type BackfillRow = {
  id: string
  text: string | null
  posted_at: string | null
  screen_name: string | null
  author_name: string | null
  lang: string | null
  tags: string[]
  retweet_count: number | null
  like_count: number | null
  reply_count: number | null
  quote_count: number | null
  has_media: boolean | null
}

// X no longer returns hashtag entities on the likes timeline, so the only
// available source is the '#tag' tokens in the text itself.
function parseTags(text: string): string[] {
  const tags = text.match(/#(\w+)/g) ?? []
  const normalized = tags.map((t) => t.slice(1).toLowerCase())
  return [...new Set(normalized)]
}

export function collectRows(): BackfillRow[] {
  const rawDir = join(process.cwd(), "raw")
  const files = readdirSync(rawDir).filter((f) =>
    f.startsWith("response-page-")
  )
  const byId = new Map<string, BackfillRow>()

  for (const file of files) {
    let page: any
    try {
      page = JSON.parse(readFileSync(join(rawDir, file), "utf8"))
    } catch {
      console.warn(`  skipping unreadable ${file}`)
      continue
    }

    const entries =
      page?.data?.user?.result?.timeline?.timeline?.instructions?.[0]
        ?.entries ?? []

    for (const entry of entries) {
      const result = entry?.content?.itemContent?.tweet_results?.result
      if (!result) continue

      // Timeline items are either a bare Tweet or a visibility wrapper.
      const tweet = result.__typename === "Tweet" ? result : result.tweet
      const id = tweet?.rest_id ?? tweet?.legacy?.id_str
      if (!id || byId.has(id)) continue

      const legacy = tweet?.legacy ?? {}
      // Long posts keep their body in note_tweet, with full_text truncated.
      const text: string =
        legacy.full_text ||
        tweet?.note_tweet?.note_tweet_results?.result?.text ||
        ""
      const author = tweet?.core?.user_results?.result?.core ?? {}

      byId.set(id, {
        id,
        text: text || null,
        posted_at: legacy.created_at ?? null,
        screen_name: author.screen_name ?? null,
        author_name: author.name ?? null,
        lang: legacy.lang ?? null,
        tags: parseTags(text),
        retweet_count: legacy.retweet_count ?? null,
        like_count: legacy.favorite_count ?? null,
        reply_count: legacy.reply_count ?? null,
        quote_count: legacy.quote_count ?? null,
        has_media:
          (legacy.extended_entities?.media?.length ?? 0) > 0 ||
          (tweet?.entities?.media?.length ?? 0) > 0,
      })
    }
  }

  return [...byId.values()]
}

// neon() is generic over its response-mode options; pin the defaults so this
// matches what `neon(url)` actually returns.
type Sql = ReturnType<typeof neon<false, false>>

// The tagged-template bulk helper (sql(rows, ...cols)) was removed in
// @neondatabase/serverless v1, so the multi-row INSERT is built explicitly.
const COLUMNS = [
  "id",
  "text",
  "posted_at",
  "screen_name",
  "author_name",
  "lang",
  "tags",
  "retweet_count",
  "like_count",
  "reply_count",
  "quote_count",
  "has_media",
] as const

const INSERT = `
    INSERT INTO tweets (${COLUMNS.join(", ")})
    VALUES %VALUES%
    ON CONFLICT (id) DO UPDATE SET
      text          = EXCLUDED.text,
      posted_at     = EXCLUDED.posted_at,
      screen_name   = EXCLUDED.screen_name,
      author_name   = EXCLUDED.author_name,
      lang          = EXCLUDED.lang,
      tags          = EXCLUDED.tags,
      retweet_count = EXCLUDED.retweet_count,
      like_count    = EXCLUDED.like_count,
      reply_count   = EXCLUDED.reply_count,
      quote_count   = EXCLUDED.quote_count,
      has_media     = EXCLUDED.has_media
`

/**
 * Writes enrichment columns for every parsed tweet whose id already exists.
 * Returns the number of rows updated.
 */
export async function backfillRows(sql: Sql, rows: BackfillRow[]) {
  if (rows.length === 0) return 0

  // Only touch ids that already exist, so this can never resurrect rows that
  // were intentionally removed.
  const existing = (await sql`
    SELECT id FROM tweets WHERE id = ANY(${rows.map((r) => r.id)}::text[])
  `) as Array<{ id: string }>
  const existingIds = new Set(existing.map((r) => r.id))
  const targets = rows.filter((r) => existingIds.has(r.id))

  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const batch = targets.slice(i, i + BATCH_SIZE)
    const tuples: string[] = []
    const params: unknown[] = []

    batch.forEach((row, rowIndex) => {
      const placeholders = COLUMNS.map((column, colIndex) => {
        params.push((row as Record<string, unknown>)[column])
        return `$${rowIndex * COLUMNS.length + colIndex + 1}`
      })
      tuples.push(`(${placeholders.join(", ")})`)
    })

    await sql.query(
      INSERT.replace("%VALUES%", tuples.join(", ")),
      params as never[]
    )
    process.stdout.write(
      `\r  ${Math.min(i + BATCH_SIZE, targets.length)}/${targets.length}`
    )
  }
  process.stdout.write("\n")
  return targets.length
}

async function main() {
  const dryRun = process.argv.includes("--dry-run")
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error("DATABASE_URL is not set (.env.local)")
    process.exit(1)
  }

  const rows = collectRows()
  console.log(`Parsed ${rows.length} unique tweets from raw/`)

  const withTags = rows.filter((r) => r.tags.length > 0)
  const withMedia = rows.filter((r) => r.has_media)
  console.log(`  with hashtags: ${withTags.length}`)
  console.log(`  with media:    ${withMedia.length}`)
  if (withTags.length > 0) {
    console.log(`  e.g. #${withTags[0].tags.join(" #")}`)
  }

  if (dryRun) {
    console.log("\n--dry-run: nothing written.")
    return
  }

  const sql = neon(url)
  const updated = await backfillRows(sql, rows)
  console.log(`\nUpdated ${updated} rows.`)
}

// Only run when invoked directly, so seed.ts can import the helpers above.
if (process.argv[1]?.endsWith("backfill.ts")) {
  void main()
}
