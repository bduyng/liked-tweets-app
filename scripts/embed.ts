/**
 * Backfills the `embedding` column for tweets that do not have one from the
 * active model yet (missing, or embedded by a different model).
 *
 * Usage: bun run db:embed [--since 6m|3y|90d|all] [--max 3000]
 *
 * --max caps how many tweets one run embeds (default 3000). The Cloudflare
 * free plan allows 10k neurons/day and billing ran well above the per-token
 * price list (10,130 tweets exhausted a full day), so 3000/day stays near
 * 95% of the allocation and leaves the rest for search queries. Run it once a
 * day; it resumes where it stopped. A daily-quota error stops the run instead
 * of retrying, so it never eats the queries' share.
 *
 * --since limits it to tweets posted in that window (read from the id, like
 * db:hydrate). Default all. Rate-limit errors (429) are retried with backoff,
 * so free tiers just make it slower.
 *
 * Requires an embedding provider; see src/lib/embeddings.ts. There is
 * deliberately no default: the search server must use the same model, and
 * this script refuses to run until one is configured.
 */
import { neon } from "@neondatabase/serverless"
import { config } from "dotenv"

import { minIdForDate, parseSince } from "../src/lib/hydrate-tweet"
import {
  EMBED_DIMENSIONS,
  resolveEmbeddingProvider,
} from "../src/lib/embeddings"

config({ path: ".env.local" })

const BATCH_SIZE = 100

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function arg(name: string, fallback: string) {
  const index = process.argv.indexOf(`--${name}`)
  return index === -1 ? fallback : (process.argv[index + 1] ?? fallback)
}

/** Retries rate-limit errors; anything else fails the run. */
async function withBackoff<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await run()
    } catch (error) {
      const message = (error as Error).message
      // Daily allocation gone (code 4006): waiting won't help until reset.
      if (/daily free allocation|"code":4006/.test(message)) throw error
      if (!/\b429\b/.test(message) || attempt >= 8) throw error
      const wait = Math.min(60_000, 5_000 * 2 ** attempt)
      process.stdout.write(`\n  rate limited; waiting ${wait / 1000}s\n`)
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

  const provider = resolveEmbeddingProvider()
  if (!provider) {
    console.error(
      [
        "No embedding provider configured — refusing to guess.",
        "",
        "Set one in .env.local and re-run:",
        "  EMBEDDINGS_PROVIDER=openai   +  EMBEDDINGS_API_KEY=sk-...",
        "  EMBEDDINGS_PROVIDER=google   +  GEMINI_API_KEY=...",
        "  EMBEDDINGS_PROVIDER=ollama   (local, no key)",
        "",
        "Lexical search keeps working without this; semantic search simply",
        "contributes no results until embeddings exist.",
      ].join("\n")
    )
    process.exit(1)
  }

  const since = parseSince(arg("since", "all"))
  const max = Math.max(0, Number(arg("max", "3000")))
  const minId = (since ? minIdForDate(since) : 0n).toString()
  console.log(
    `Provider: ${provider.id}${since ? `, tweets posted since ${since.toISOString().slice(0, 10)}` : ""}`
  )
  const sql = neon(url)

  const [{ n: total }] = await sql`
    SELECT count(*)::int AS n FROM tweets
    WHERE btrim(coalesce(text, '')) <> ''
      AND embedding_model IS DISTINCT FROM ${provider.id}
      AND id::numeric >= ${minId}::numeric
  `
  console.log(`Rows needing embeddings: ${total} (this run: up to ${max})`)
  if (total === 0) {
    console.log("Nothing to do.")
    return
  }

  let done = 0
  while (done < max) {
    const batch = await sql`
      SELECT id, text, screen_name, author_name FROM tweets
      WHERE btrim(coalesce(text, '')) <> ''
        AND embedding_model IS DISTINCT FROM ${provider.id}
        AND id::numeric >= ${minId}::numeric
      ORDER BY created_at DESC
      LIMIT ${Math.min(BATCH_SIZE, max - done)}
    `
    if (batch.length === 0) break

    // Include the author so the vector carries who said it, matching the
    // weighting the lexical index already applies.
    const inputs = batch.map((row) => {
      const author = row.screen_name
        ? `${row.author_name ?? row.screen_name} (@${row.screen_name}): `
        : ""
      return `${author}${row.text}`.slice(0, 8000)
    })

    const vectors = await withBackoff(() => provider.embed(inputs, "document"))
    if (vectors.length !== batch.length) {
      throw new Error(
        `${provider.name} returned ${vectors.length} vectors for ${batch.length} inputs`
      )
    }
    for (const vector of vectors) {
      if (vector.length !== EMBED_DIMENSIONS) {
        throw new Error(
          `${provider.name} returned ${vector.length} dims, expected ${EMBED_DIMENSIONS}`
        )
      }
    }

    // One round trip per batch instead of one per row.
    await sql`
      UPDATE tweets t
      SET embedding = v.embedding::halfvec, embedding_model = ${provider.id}
      FROM unnest(
        ${batch.map((row) => row.id as string)}::text[],
        ${vectors.map((v) => `[${v.join(",")}]`)}::text[]
      ) AS v(id, embedding)
      WHERE t.id = v.id
    `

    done += batch.length
    process.stdout.write(`\r  ${done}/${total}`)
  }

  process.stdout.write(
    `\n\nDone. ${done} embeddings written, ${Math.max(0, total - done)} left.\n`
  )
}

void main()
