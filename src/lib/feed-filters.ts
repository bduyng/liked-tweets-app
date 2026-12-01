/**
 * Feed filters shared by the URL, the filter panel and the server query.
 * Kept free of server imports so client code can use it.
 */

/** Most tweets one query returns; a count at this cap means "at least". */
export const MAX_RESULTS = 5000

/** Posted-date windows, in days. */
export const SINCE_WINDOWS = { "7d": 7, "30d": 30, "365d": 365 } as const
export type SinceWindow = keyof typeof SINCE_WINDOWS

export function parseSinceWindow(value: unknown): SinceWindow | undefined {
  return typeof value === "string" && Object.hasOwn(SINCE_WINDOWS, value)
    ? (value as SinceWindow)
    : undefined
}

/**
 * Result order. "liked" is the order the likes were captured, "recent" the
 * tweet's publish time, "relevant" the search ranking. "relevant" only
 * means something with a text query; without one it falls back to "liked".
 */
export const SORT_ORDERS = ["liked", "recent", "relevant"] as const
export type SortOrder = (typeof SORT_ORDERS)[number]

export function parseSortOrder(value: unknown): SortOrder {
  return SORT_ORDERS.includes(value as SortOrder)
    ? (value as SortOrder)
    : "liked"
}

export const SORT_LABELS: Record<SortOrder, string> = {
  liked: "Liked order",
  recent: "Newest posts",
  relevant: "Relevance",
}

/** Sorts worth offering for a search; relevance needs free text to rank. */
export function sortOptionsFor(textQuery: string): Array<SortOrder> {
  return textQuery.trim()
    ? ["liked", "recent", "relevant"]
    : ["liked", "recent"]
}

/** The order the server actually applies for this sort and query. */
export function effectiveSort(sort: SortOrder, textQuery: string): SortOrder {
  return sort === "relevant" && !textQuery.trim() ? "liked" : sort
}
