import { normalizeSearchTerm } from "./search-history"
import type { SearchHistory, SearchHistoryEntry } from "./search-history"

import { getSqlClient } from "@/data/db"

const PINNED_LIMIT = 50
const RECENT_LIMIT = 10

type SearchHistoryRow = {
  query: string
  pinned: boolean
}

const toEntry = (row: SearchHistoryRow): SearchHistoryEntry => ({
  query: row.query,
  pinned: row.pinned,
})

export async function getSearchHistory(): Promise<SearchHistory> {
  const sql = getSqlClient()

  // Pinned entries are loaded separately from recent ones: a bookmark pinned
  // months ago must not fall out of the top-N window of recent searches.
  const [pinned, recent] = await Promise.all([
    sql`
      SELECT query, pinned
      FROM search_history
      WHERE pinned
      ORDER BY pinned_at DESC NULLS LAST, last_searched_at DESC
      LIMIT ${PINNED_LIMIT}
    `,
    sql`
      SELECT query, pinned
      FROM search_history
      WHERE NOT pinned
      ORDER BY last_searched_at DESC
      LIMIT ${RECENT_LIMIT}
    `,
  ])

  return {
    pinned: (pinned as Array<SearchHistoryRow>).map(toEntry),
    recent: (recent as Array<SearchHistoryRow>).map(toEntry),
  }
}

export async function recordSearch(raw: string): Promise<SearchHistory> {
  const query = normalizeSearchTerm(raw)
  if (!query) return getSearchHistory()

  const sql = getSqlClient()
  await sql`
    INSERT INTO search_history (query, normalized_query)
    VALUES (${query}, ${query.toLowerCase()})
    ON CONFLICT (normalized_query) DO UPDATE SET
      last_searched_at = CURRENT_TIMESTAMP,
      search_count = search_history.search_count + 1
  `

  return getSearchHistory()
}

export async function togglePinnedSearch(raw: string): Promise<SearchHistory> {
  const key = normalizeSearchTerm(raw).toLowerCase()
  if (!key) return getSearchHistory()

  const sql = getSqlClient()
  // The CASE reads the pre-update value: pinning stamps the time, unpinning
  // clears it so re-pinning later resurfaces the bookmark at the top.
  await sql`
    UPDATE search_history
    SET pinned = NOT pinned,
        pinned_at = CASE WHEN pinned THEN NULL ELSE CURRENT_TIMESTAMP END
    WHERE normalized_query = ${key}
  `

  return getSearchHistory()
}

export async function deleteSearchEntry(raw: string): Promise<SearchHistory> {
  const key = normalizeSearchTerm(raw).toLowerCase()
  if (!key) return getSearchHistory()

  const sql = getSqlClient()
  await sql`DELETE FROM search_history WHERE normalized_query = ${key}`

  return getSearchHistory()
}

export async function clearRecentSearches(): Promise<SearchHistory> {
  const sql = getSqlClient()
  // Bookmark rows survive "Clear"; the clear action only empties the history.
  await sql`DELETE FROM search_history WHERE NOT pinned`

  return getSearchHistory()
}
