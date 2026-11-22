/**
 * Embedding providers, shared by the backfill script (documents) and the
 * search server function (queries). Both sides must use the same model, or
 * the vectors live in different spaces and cosine distance is meaningless.
 * Rows record the model that produced them in `embedding_model`, and search
 * only compares against rows from the active model.
 *
 * Configure one of:
 *   EMBEDDINGS_PROVIDER=openai   EMBEDDINGS_API_KEY=sk-...
 *   EMBEDDINGS_PROVIDER=google   GEMINI_API_KEY=...
 *   EMBEDDINGS_PROVIDER=cloudflare   CLOUDFLARE_ACCOUNT_ID=...
 *                                    CLOUDFLARE_API_TOKEN=... (Workers AI)
 *   EMBEDDINGS_PROVIDER=ollama   (local, no key; OLLAMA_HOST defaults to
 *                                 http://localhost:11434)
 * Optional: EMBEDDINGS_MODEL to override the per-provider default.
 */

/** Width of the `embedding` column. Smaller vectors are zero-padded. */
export const EMBED_DIMENSIONS = 768

/**
 * Retrieval models embed questions and passages differently; some need to be
 * told which one they are looking at.
 */
export type EmbedKind = "query" | "document"

export type EmbeddingProvider = {
  name: string
  model: string
  /** Stored in `embedding_model`; identifies the vector space. */
  id: string
  embed: (
    texts: Array<string>,
    kind: EmbedKind
  ) => Promise<Array<Array<number>>>
}

/**
 * Zero-pads to the column width. Cosine distance is scale-free and the extra
 * zeros add nothing to either the dot product or the norms, so padding does
 * not change the ranking.
 */
export function padVector(vector: Array<number>): Array<number> {
  if (vector.length > EMBED_DIMENSIONS) {
    throw new Error(
      `embedding has ${vector.length} dims, column holds ${EMBED_DIMENSIONS}`
    )
  }
  if (vector.length === EMBED_DIMENSIONS) return vector
  return [
    ...vector,
    ...Array.from({ length: EMBED_DIMENSIONS - vector.length }, () => 0),
  ]
}

async function readJson(response: Response, provider: string) {
  if (!response.ok) {
    throw new Error(`${provider} ${response.status}: ${await response.text()}`)
  }
  return response.json()
}

function make(
  name: string,
  model: string,
  embed: EmbeddingProvider["embed"]
): EmbeddingProvider {
  return { name, model, id: `${name}:${model}`, embed }
}

/** Returns null when no provider is configured; never guesses one. */
export function resolveEmbeddingProvider(
  env: Record<string, string | undefined> = process.env
): EmbeddingProvider | null {
  const choice = env.EMBEDDINGS_PROVIDER?.trim().toLowerCase()

  if (choice === "openai") {
    const key = env.EMBEDDINGS_API_KEY
    if (!key) throw new Error("EMBEDDINGS_API_KEY is required for openai")
    const model = env.EMBEDDINGS_MODEL ?? "text-embedding-3-small"
    return make("openai", model, async (texts) => {
      const payload = await readJson(
        await fetch("https://api.openai.com/v1/embeddings", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${key}`,
            "Content-Type": "application/json",
          },
          // Only the text-embedding-3 family accepts `dimensions`.
          body: JSON.stringify(
            model.startsWith("text-embedding-3")
              ? { model, input: texts, dimensions: EMBED_DIMENSIONS }
              : { model, input: texts }
          ),
        }),
        "openai"
      )
      return payload.data.map((d: { embedding: Array<number> }) =>
        padVector(d.embedding)
      )
    })
  }

  if (choice === "google") {
    const key = env.GEMINI_API_KEY
    if (!key) throw new Error("GEMINI_API_KEY is required for google")
    const model = env.EMBEDDINGS_MODEL ?? "gemini-embedding-001"
    return make("google", model, async (texts, kind) => {
      const payload = await readJson(
        await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": key,
            },
            body: JSON.stringify({
              requests: texts.map((text) => ({
                model: `models/${model}`,
                content: { parts: [{ text }] },
                taskType:
                  kind === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
                outputDimensionality: EMBED_DIMENSIONS,
              })),
            }),
          }
        ),
        "google"
      )
      return payload.embeddings.map((e: { values: Array<number> }) =>
        padVector(e.values)
      )
    })
  }

  if (choice === "cloudflare") {
    const account = env.CLOUDFLARE_ACCOUNT_ID
    const token = env.CLOUDFLARE_API_TOKEN
    if (!account || !token) {
      throw new Error(
        "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required for cloudflare"
      )
    }
    // Workers AI free plan: 10k neurons/day, about 1.6M tokens of
    // bge-base. Requests past that are refused, never billed.
    const model = env.EMBEDDINGS_MODEL ?? "@cf/baai/bge-base-en-v1.5"
    // BGE v1.5 retrieves better when short queries carry this instruction;
    // passages are embedded as-is.
    const queryPrefix = model.includes("bge-")
      ? "Represent this sentence for searching relevant passages: "
      : ""
    return make("cloudflare", model, async (texts, kind) => {
      const payload = await readJson(
        await fetch(
          `https://api.cloudflare.com/client/v4/accounts/${account}/ai/run/${model}`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              text: texts.map((t) => (kind === "query" ? queryPrefix + t : t)),
            }),
          }
        ),
        "cloudflare"
      )
      return (payload.result.data as Array<Array<number>>).map(padVector)
    })
  }

  if (choice === "ollama") {
    const host = env.OLLAMA_HOST ?? "http://localhost:11434"
    const model = env.EMBEDDINGS_MODEL ?? "nomic-embed-text"
    // nomic-embed-text is trained with these task prefixes and ranks
    // noticeably worse without them.
    const prefix = model.startsWith("nomic-embed-text")
      ? { query: "search_query: ", document: "search_document: " }
      : { query: "", document: "" }
    return make("ollama", model, async (texts, kind) => {
      const payload = await readJson(
        await fetch(`${host}/api/embed`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            model,
            input: texts.map((text) => prefix[kind] + text),
          }),
        }),
        "ollama"
      )
      return (payload.embeddings as Array<Array<number>>).map(padVector)
    })
  }

  if (choice) {
    throw new Error(`Unknown EMBEDDINGS_PROVIDER "${choice}"`)
  }
  return null
}
