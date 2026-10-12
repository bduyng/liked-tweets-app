import { createServerFn } from "@tanstack/react-start"
import { getSavedTweetsFromDb, updateTweets } from "./tweets.server"

export const refreshTweets = createServerFn({ method: "POST" }).handler(
  async () => {
    const newIds = await updateTweets()
    return newIds
  }
)

export const fetchSavedTweetIds = createServerFn({ method: "GET" }).handler(
  async (args: any) => {
    const query = args?.data || ""
    return getSavedTweetsFromDb(query)
  }
)
