/**
 * Backfills the `embedding` column for tweets that do not have one yet.
 *
 * Usage: pnpm db:embed
 *
 * Requires an embedding provider. There is deliberately no default: the
 * dimension of the column (1536) is only correct for some models, and
 * silently writing vectors from the wrong one would poison every semantic
 * search. This script refuses to run until a provider is configured.
 *
 * Configure one of:
 *   EMBEDDINGS_PROVIDER=openai        EMBEDDINGS_API_KEY=sk-...
 *   EMBEDDINGS_PROVIDER=google        GEMINI_API_KEY=...
 *   EMBEDDINGS_PROVIDER=ollama        (local, no key; OLLAMA_HOST defaults
 *                                      to http://localhost:11434)
 * Optional: EMBEDDINGS_MODEL to override the per-provider default.
 */
import { neon } from "@neondatabase/serverless"
import { config } from "dotenv"

config({ path: ".env.local" })

const BATCH_SIZE = 100
/** Rows whose text starts with the capture prefix still search fine. */
const EMBED_DIMENSIONS = 1536

type Provider = {
  name: string
  model: string
  dimensions: number
  embed: (texts: Array<string>) => Promise<Array<Array<number>>>
}

function resolveProvider(): Provider | null {
  const choice = process.env.EMBEDDINGS_PROVIDER?.toLowerCase()

  if (choice === "openai") {
    const key = process.env.EMBEDDINGS_API_KEY
    if (!key) throw new Error("EMBEDDINGS_API_KEY is required for openai")
    const model = process.env.EMBEDDINGS_MODEL ?? "text-embedding-3-small"
    return {
      name: "openai",
      model,
      dimensions: EMBED_DIMENSIONS,
      async embed(texts) {
        const response = await fetch("https://api.openai.com/v1/embeddings", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ model, input: texts }),
        })
        if (!response.ok) {
          throw new Error(`openai ${response.status}: ${await response.text()}`)
        }
        const payload = await response.json()
        return payload.data.map((d: any) => d.embedding as Array<number>)
      },
    }
  }

  if (choice === "google") {
    const key = process.env.GEMINI_API_KEY
    if (!key) throw new Error("GEMINI_API_KEY is required for google")
    // text-embedding-004 is 768; embed it into the 1536-dim column by
    // padding, which preserves cosine similarity.
    const model = process.env.EMBEDDINGS_MODEL ?? "text-embedding-004"
    return {
      name: "google",
      model,
      dimensions: EMBED_DIMENSIONS,
      async embed(texts) {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${key}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              requests: texts.map((text) => ({
                model: `models/${model}`,
                content: { parts: [{ text }] },
              })),
            }),
          }
        )
        if (!response.ok) {
          throw new Error(`google ${response.status}: ${await response.text()}`)
        }
        const payload = await response.json()
        return payload.embeddings.map((e: any) => {
          const raw = e.values as Array<number>
          // Zero-pad to the column width. Cosine distance is scale-free, so
          // padding does not change the ranking it produces.
          return [
            ...raw,
            ...Array.from({ length: EMBED_DIMENSIONS - raw.length }, () => 0),
          ]
        })
      },
    }
  }

  if (choice === "ollama") {
    const host = process.env.OLLAMA_HOST ?? "http://localhost:11434"
    const model = process.env.EMBEDDINGS_MODEL ?? "nomic-embed-text"
    return {
      name: "ollama",
      model,
      dimensions: EMBED_DIMENSIONS,
      async embed(texts) {
        const vectors: Array<Array<number>> = []
        for (const text of texts) {
          const response = await fetch(`${host}/api/embeddings`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ model, prompt: text }),
          })
          if (!response.ok) {
            throw new Error(
              `ollama ${response.status}: ${await response.text()}`
            )
          }
          const payload = await response.json()
          const raw = payload.embedding as Array<number>
          vectors.push([
            ...raw,
            ...Array.from({ length: EMBED_DIMENSIONS - raw.length }, () => 0),
          ])
        }
        return vectors
      },
    }
  }

  return null
}

async function main() {
  const url = process.env.DATABASE_URL
  if (!url) {
    console.error("DATABASE_URL is not set (.env.local)")
    process.exit(1)
  }

  const provider = resolveProvider()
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

  console.log(`Provider: ${provider.name} (${provider.model})`)
  const sql = neon(url)

  const total = await sql`
    SELECT count(*)::int AS n FROM tweets
    WHERE embedding IS NULL AND btrim(coalesce(text, '')) <> ''
  `
  console.log(`Rows needing embeddings: ${total[0].n}`)
  if (total[0].n === 0) {
    console.log("Nothing to do.")
    return
  }

  let done = 0
  while (true) {
    const batch = await sql`
      SELECT id, text FROM tweets
      WHERE embedding IS NULL AND btrim(coalesce(text, '')) <> ''
      ORDER BY created_at DESC
      LIMIT ${BATCH_SIZE}
    `
    if (batch.length === 0) break

    // Include the author so the vector carries who said it, matching the
    // weighting the lexical index already applies.
    const inputs = batch.map((row: any) => {
      const author = row.screen_name ? `@${row.screen_name}: ` : ""
      return `${author}${row.text}`.slice(0, 8000)
    })

    const vectors = await provider.embed(inputs)
    for (let i = 0; i < batch.length; i++) {
      const vector = vectors[i]
      if (!vector) continue
      if (vector.length !== provider.dimensions) {
        throw new Error(
          `${provider.name} returned ${vector.length} dims, expected ${provider.dimensions}`
        )
      }
      await sql.query(
        "UPDATE tweets SET embedding = $1::vector WHERE id = $2",
        [`[${vector.join(",")}]`, batch[i].id] as never[]
      )
    }

    done += batch.length
    process.stdout.write(`\r  ${done}/${total[0].n}`)
  }

  process.stdout.write(`\n\nDone. ${done} embeddings written.`)
}

void main()
