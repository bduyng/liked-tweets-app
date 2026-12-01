/**
 * Fills in text and metadata for tweets stored as ids only, from X's public
 * syndication endpoint (the one react-tweet renders from). No cookies.
 *
 * Usage: bun run db:hydrate [--since 6m|3y|90d|all] [--rps 4] [--dry-run]
 *
 * --since filters by when the tweet was posted, read from the id itself
 * (tweet ids are snowflakes that encode their creation time). Default 6m.
 *
 * Resumable: it only selects rows that still have no text and are not marked
 * unavailable, so an interrupted run picks up where it stopped. Tweets X
 * reports deleted or private get `unavailable_at` and are not asked for again.
 *
 * Run `bun run db:embed` afterwards to embed the new text.
 */
import { neon } from "@neondatabase/serverless"
import { config } from "dotenv"
import { getTweet } from "react-tweet/api"

import { minIdForDate, parseSince, toRow } from "../src/lib/hydrate-tweet"
import type { HydratedRow } from "../src/lib/hydrate-tweet"

config({ path: ".env.local", quiet: true })

function arg(name: string, fallback: string) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : (process.argv[index + 1] ?? fallback)
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Neon over HTTP: a dropped connection should not end a long run. */
async function retryDb<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      if (attempt >= 5) throw error
      console.warn(`\n  db: ${(error as Error).message}; retrying`)
      await sleep(3000 * 2 ** attempt)
    }
  }
}

type Outcome =
  | { kind: "ok"; row: HydratedRow }
  | { kind: "unavailable"; id: string }

/**
 * getTweet returns undefined for deleted/private tweets (after logging a
 * warning) and throws on other failures, including rate limits. Those are
 * retried with backoff, never marked unavailable.
 */
async function fetchOne(id: string): Promise<Outcome> {
  for (let attempt = 0; ; attempt++) {
    try {
      const tweet = await getTweet(id)
      return tweet?.text != null
        ? { kind: "ok", row: toRow(id, tweet) }
        : { kind: "unavailable", id }
    } catch (error) {
      if (attempt >= 4) throw error
      const wait = 2000 * 2 ** attempt
      console.warn(
        `\n  ${id}: ${(error as Error).message}; retrying in ${wait / 1000}s`
      )
      await sleep(wait)
    }
  }
}

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error("DATABASE_URL is not set (.env.local)")
    process.exit(1)
  }
  const since = parseSince(arg("since", "6m"))
  const rps = Math.max(1, Number(arg("rps", "4")))
  const dryRun = process.argv.includes("--dry-run")
  const minId = since ? minIdForDate(since) : 0n

  const sql = neon(url)
  // Ids are compared numerically: as text, "9…" would sort after "1…".
  const rows = await sql`
    SELECT id FROM tweets
    WHERE btrim(coalesce(text, '')) = ''
      AND unavailable_at IS NULL
      AND id::numeric >= ${minId.toString()}::numeric
    ORDER BY id::numeric DESC
  `
  const ids = rows.map((row) => row.id as string)
  console.log(
    `Tweets without text${since ? ` posted since ${since.toISOString().slice(0, 10)}` : ""}: ${ids.length}`
  )
  if (dryRun || ids.length === 0) return

  // react-tweet logs one warning per private/deleted tweet; the summary
  // below counts them instead.
  const warn = console.warn
  console.warn = (...args: Array<unknown>) => {
    if (String(args[0]).includes("made private")) return
    if (String(args[0]).includes("not found")) return
    warn(...args)
  }

  // Fetch `rps` tweets at a time, once per second, then write the batch.
  let ok = 0
  let unavailable = 0
  const batchSize = rps * 5
  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize)
    const outcomes: Array<Outcome> = []
    for (let j = 0; j < batch.length; j += rps) {
      const started = Date.now()
      outcomes.push(
        ...(await Promise.all(batch.slice(j, j + rps).map(fetchOne)))
      )
      await sleep(Math.max(0, 1000 - (Date.now() - started)))
    }

    const found = outcomes.flatMap((o) => (o.kind === "ok" ? [o.row] : []))
    const missing = outcomes.flatMap((o) =>
      o.kind === "unavailable" ? [o.id] : []
    )
    if (found.length > 0) {
      await retryDb(
        () => sql`
        UPDATE tweets t SET
          text        = v.text,
          posted_at   = v.posted_at,
          screen_name = v.screen_name,
          author_name = v.author_name,
          lang        = v.lang,
          tags        = v.tags,
          like_count  = v.like_count,
          reply_count = v.reply_count,
          has_media   = v.has_media
        FROM jsonb_to_recordset(${JSON.stringify(found)}::jsonb) AS v(
          id text, text text, posted_at timestamptz, screen_name text,
          author_name text, lang text, tags text[], like_count int,
          reply_count int, has_media boolean
        )
        WHERE t.id = v.id
      `
      )
    }
    if (missing.length > 0) {
      await retryDb(
        () => sql`
        UPDATE tweets SET unavailable_at = now()
        WHERE id = ANY(${missing}::text[])
      `
      )
    }
    ok += found.length
    unavailable += missing.length
    process.stdout.write(
      `\r  ${i + batch.length}/${ids.length}  (ok ${ok}, unavailable ${unavailable})`
    )
  }
  process.stdout.write(
    `\n\nDone. ${ok} hydrated, ${unavailable} unavailable. Next: bun run db:embed\n`
  )
}

void main()
