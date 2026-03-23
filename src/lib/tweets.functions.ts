import { createServerFn } from "@tanstack/react-start"
import { updateTweets } from "./tweets.server"

import INITIAL_TWEETS from "@/db/tweet-ids.json"

export const refreshTweets = createServerFn({ method: "POST" }).handler(
  async () => {
    const newIds = await updateTweets()
    return newIds
  }
)

export const fetchSavedTweetIds = createServerFn({ method: "GET" }).handler(
  async () => {
    return INITIAL_TWEETS
  }
)
