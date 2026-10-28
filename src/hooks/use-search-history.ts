import * as React from "react"

import type { SearchHistory } from "@/lib/search-history"
import {
  clearSearchHistory,
  deleteSavedSearchTerm,
  fetchSearchHistory,
  saveSearchTerm,
  togglePinnedSavedSearch,
} from "@/lib/search-history.functions"

const EMPTY_HISTORY: SearchHistory = { pinned: [], recent: [] }

/**
 * Owns the search history/bookmark state.
 *
 * Every mutation server call returns the full list, so the UI never has to
 * guess how recording, deduping or re-pinning changed the ordering — it just
 * replaces its copy with the authoritative one.
 */
export function useSearchHistory() {
  const [history, setHistory] = React.useState<SearchHistory>(EMPTY_HISTORY)
  // Mutations can overlap (type, then pin) and their responses can land out of
  // order; only the newest request is allowed to update the UI.
  const requestIdRef = React.useRef(0)

  React.useEffect(() => {
    let cancelled = false
    const requestId = ++requestIdRef.current

    fetchSearchHistory()
      .then((next) => {
        if (!cancelled && requestId === requestIdRef.current) setHistory(next)
      })
      .catch((error) => {
        console.error("Failed to load search history:", error)
      })

    return () => {
      cancelled = true
    }
  }, [])

  const run = React.useCallback(
    async (action: () => Promise<SearchHistory>) => {
      const requestId = ++requestIdRef.current
      try {
        const next = await action()
        if (requestId === requestIdRef.current) setHistory(next)
      } catch (error) {
        console.error("Failed to update search history:", error)
      }
    },
    []
  )

  const saveSearch = React.useCallback(
    (query: string) => run(() => saveSearchTerm({ data: { query } })),
    [run]
  )

  const togglePin = React.useCallback(
    (query: string) => run(() => togglePinnedSavedSearch({ data: { query } })),
    [run]
  )

  const removeSearch = React.useCallback(
    (query: string) => run(() => deleteSavedSearchTerm({ data: { query } })),
    [run]
  )

  const clearRecent = React.useCallback(
    () => run(() => clearSearchHistory()),
    [run]
  )

  return {
    ...history,
    saveSearch,
    togglePin,
    removeSearch,
    clearRecent,
  }
}
