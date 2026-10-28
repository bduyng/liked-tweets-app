export type SearchHistoryEntry = {
  query: string
  pinned: boolean
}

export type SearchHistory = {
  /** Bookmarks, newest pin first. Rendered in the sidebar. */
  pinned: Array<SearchHistoryEntry>
  /** Unpinned searches, most recent first. Rendered in the search popover. */
  recent: Array<SearchHistoryEntry>
}

/** Collapses whitespace so "  react  hooks " and "react hooks" share a row. */
export function normalizeSearchTerm(raw: string): string {
  return raw.replace(/\s+/g, " ").trim()
}
