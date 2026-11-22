import { resolveEmbeddingProvider } from "./embeddings"
import type { EmbeddingProvider } from "./embeddings"

/** Distinct queries kept in memory. Users re-run the same searches a lot. */
const CACHE_SIZE = 200

/** A search should not wait long on the semantic arm; lexical still answers. */
const TIMEOUT_MS = 2500

export type QueryEmbedding = {
  vector: Array<number>
  /** The `embedding_model` value rows must carry to be comparable. */
  model: string
}

let provider: EmbeddingProvider | null | undefined
const cache = new Map<string, QueryEmbedding>()

function getProvider() {
  if (provider === undefined) {
    try {
      provider = resolveEmbeddingProvider()
    } catch (error) {
      console.warn("[search] embeddings disabled:", (error as Error).message)
      provider = null
    }
  }
  return provider
}

/**
 * Embeds a search query for the semantic arm of hybrid search.
 *
 * Returns null when no provider is configured or the call fails or times out:
 * search then runs lexical only, which is the right degradation for a search
 * box. Failures are not cached, so the next search retries.
 */
export async function embedQuery(
  query: string
): Promise<QueryEmbedding | null> {
  const text = query.trim()
  const active = getProvider()
  if (!text || !active) return null

  const key = text.toLowerCase().replace(/\s+/g, " ")
  const hit = cache.get(key)
  if (hit) {
    // Re-insert to mark as most recently used.
    cache.delete(key)
    cache.set(key, hit)
    return hit
  }

  try {
    const [vector] = await Promise.race([
      active.embed([text], "query"),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS)
      ),
    ])
    if (!vector) return null
    const result = { vector, model: active.id }
    cache.set(key, result)
    if (cache.size > CACHE_SIZE) {
      cache.delete(cache.keys().next().value as string)
    }
    return result
  } catch (error) {
    console.warn("[search] query embedding failed:", (error as Error).message)
    return null
  }
}
