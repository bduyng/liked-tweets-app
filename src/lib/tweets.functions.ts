import { createServerFn } from "@tanstack/react-start"
import { getSavedTweetsFromDb, updateTweets } from "./tweets.server"

export const refreshTweets = createServerFn({ method: "POST" }).handler(
  async () => {
    const newIds = await updateTweets()
    return newIds
  }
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
