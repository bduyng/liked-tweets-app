import { createServerFn } from "@tanstack/react-start"
import {
  getDatabaseStats,
  getLatestLikedAt,
  getSavedTweetsFromDb,
  getTweetIdsLikedAfter,
  updateTweets,
} from "./tweets.server"

/**
 * Syncs likes from X (throttled server-side) and returns every like stored
 * after `since`, the newest like the caller already shows. Answering from the
 * database rather than from this call's sync means a tab still learns about
 * likes another tab's sync pulled in.
 */
export const refreshTweets = createServerFn({ method: "POST" })
  .validator((data: { since: string | null }) => data)
  .handler(async ({ data }) => {
    await updateTweets()
    const latest = await getLatestLikedAt()
    const ids = data.since ? await getTweetIdsLikedAfter(data.since) : []
    return { ids, latest }
  })

export const fetchLatestLikedAt = createServerFn({ method: "GET" }).handler(
  async () => getLatestLikedAt()
)

export const fetchSavedTweetIds = createServerFn({ method: "GET" }).handler(
  async ({ data }: { data: unknown }) => {
    // Callers may send a bare query string (the original shape) or a full
    // search object.
    if (typeof data === "string") {
      return getSavedTweetsFromDb(data)
    }
    return getSavedTweetsFromDb((data ?? {}) as Record<string, unknown>)
  }
)

export const fetchDatabaseStats = createServerFn({ method: "GET" }).handler(
  async () => getDatabaseStats()
)
