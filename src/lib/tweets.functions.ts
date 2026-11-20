import { createServerFn } from "@tanstack/react-start"

import { parseSinceWindow, parseSortOrder } from "./feed-filters"
import {
  getDatabaseStats,
  getLatestLikedAt,
  getSavedTweetsFromDb,
  getTweetIdsLikedAfter,
  updateTweets,
} from "./tweets.server"
import type { SearchOptions } from "./tweets.server"

// Server-function inputs arrive over the network, so each is parsed here
// rather than trusted as typed.

const optionalString = (value: unknown) =>
  typeof value === "string" && value !== "" ? value : undefined

/**
 * Accepts a bare query string (the original shape) or a search object, and
 * keeps only known fields. Notably drops `embedding`: the client never
 * supplies one.
 */
function parseSearchOptions(input: unknown): SearchOptions {
  if (typeof input === "string") return { query: input }
  if (typeof input !== "object" || input === null) return {}
  const raw = input as Record<string, unknown>
  return {
    query: optionalString(raw.query),
    author: optionalString(raw.author),
    tag: optionalString(raw.tag),
    sort: parseSortOrder(raw.sort),
    media: raw.media === true ? true : undefined,
    since: parseSinceWindow(raw.since),
    limit:
      typeof raw.limit === "number" &&
      Number.isInteger(raw.limit) &&
      raw.limit > 0
        ? raw.limit
        : undefined,
  }
}

/** `since` must be a real timestamp; anything else means "nothing seen yet". */
function parseRefreshInput(input: unknown): { since: string | null } {
  const since =
    typeof input === "object" && input !== null
      ? (input as { since?: unknown }).since
      : undefined
  if (typeof since !== "string" || Number.isNaN(Date.parse(since))) {
    return { since: null }
  }
  return { since: new Date(since).toISOString() }
}

/**
 * Syncs likes from X (throttled server-side) and returns every like stored
 * after `since`, the newest like the caller already shows. Answering from the
 * database rather than from this call's sync means a tab still learns about
 * likes another tab's sync pulled in.
 */
export const refreshTweets = createServerFn({ method: "POST" })
  .validator(parseRefreshInput)
  .handler(async ({ data }) => {
    await updateTweets()
    const latest = await getLatestLikedAt()
    const ids = data.since ? await getTweetIdsLikedAfter(data.since) : []
    return { ids, latest }
  })

export const fetchLatestLikedAt = createServerFn({ method: "GET" }).handler(
  async () => getLatestLikedAt()
)

export const fetchSavedTweetIds = createServerFn({ method: "GET" })
  .validator(parseSearchOptions)
  .handler(async ({ data }) => getSavedTweetsFromDb(data))

export const fetchDatabaseStats = createServerFn({ method: "GET" }).handler(
  async () => getDatabaseStats()
)
