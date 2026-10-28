import { createServerFn } from "@tanstack/react-start"

import {
  clearRecentSearches,
  deleteSearchEntry,
  getSearchHistory,
  recordSearch,
  togglePinnedSearch,
} from "./search-history.server"

type SearchTermInput = {
  query: string
}

/**
 * Runs at the server-function boundary, where input is untrusted.
 */
function parseSearchTermInput(input: unknown): SearchTermInput {
  if (typeof input === "object" && input !== null && "query" in input) {
    const { query } = input as { query?: unknown }
    if (typeof query === "string") return { query }
  }
  return { query: "" }
}

export const fetchSearchHistory = createServerFn({ method: "GET" }).handler(
  async () => getSearchHistory()
)

export const saveSearchTerm = createServerFn({ method: "POST" })
  .validator(parseSearchTermInput)
  .handler(async ({ data }) => recordSearch(data.query))

export const togglePinnedSavedSearch = createServerFn({ method: "POST" })
  .validator(parseSearchTermInput)
  .handler(async ({ data }) => togglePinnedSearch(data.query))

export const deleteSavedSearchTerm = createServerFn({ method: "POST" })
  .validator(parseSearchTermInput)
  .handler(async ({ data }) => deleteSearchEntry(data.query))

export const clearSearchHistory = createServerFn({ method: "POST" }).handler(
  async () => clearRecentSearches()
)
