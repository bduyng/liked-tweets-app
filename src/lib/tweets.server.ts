import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { get } from "es-toolkit/compat"

import { getXSessionHeaders, getXUserId } from "./x-session"
import { getSqlClient } from "@/data/db"
import { parseSearchQuery } from "./parse-search"
import { MAX_RESULTS, SINCE_WINDOWS } from "./feed-filters"
import { likedAtTimestamps, scanLikesPage } from "./like-sync"
import { embedQuery } from "./query-embedding.server"
import type { QueryEmbedding } from "./query-embedding.server"
import type { SinceWindow, SortOrder } from "./feed-filters"

type LikeEntry = {
  entryId: string
  sortIndex: string
  content: {
    entryType?: string
    itemContent?: {
      tweet_results?: {
        result?: any
      }
    }
    value?: string
    cursorType?: string
  }
}

/**
 * Debug aid: dumps each Likes page to ./raw when that folder exists (create
 * it locally to inspect X's payloads). Serverless disks are read-only.
 */
function saveRawResponse(data: unknown, pageCount: number) {
  const dir = join(process.cwd(), "raw")
  if (!existsSync(dir)) return
  try {
    writeFileSync(
      join(dir, `response-page-${pageCount}.json`),
      JSON.stringify(data, null, 2)
    )
  } catch (error) {
    console.error(`Failed to save raw response:`, error)
  }
}

async function fetchLikedRawTweetIds(cursor: string = "", pageCount?: number) {
  const params = new URLSearchParams({
    variables: JSON.stringify({
      userId: getXUserId(),
      count: 100,
      cursor,
      includePromotedContent: false,
      withClientEventToken: false,
      withBirdwatchNotes: false,
      withVoice: true,
    }),
    features: JSON.stringify({
      rweb_video_screen_enabled: false,
      profile_label_improvements_pcf_label_in_post_enabled: true,
      responsive_web_profile_redirect_enabled: false,
      rweb_tipjar_consumption_enabled: true,
      verified_phone_label_enabled: false,
      creator_subscriptions_tweet_preview_api_enabled: true,
      responsive_web_graphql_timeline_navigation_enabled: true,
      responsive_web_graphql_skip_user_profile_image_extensions_enabled: false,
      premium_content_api_read_enabled: false,
      communities_web_enable_tweet_community_results_fetch: true,
      c9s_tweet_anatomy_moderator_badge_enabled: true,
      responsive_web_grok_analyze_button_fetch_trends_enabled: false,
      responsive_web_grok_analyze_post_followups_enabled: true,
      responsive_web_jetfuel_frame: true,
      responsive_web_grok_share_attachment_enabled: true,
      articles_preview_enabled: true,
      responsive_web_edit_tweet_api_enabled: true,
      graphql_is_translatable_rweb_tweet_is_translatable_enabled: true,
      view_counts_everywhere_api_enabled: true,
      longform_notetweets_consumption_enabled: true,
      responsive_web_twitter_article_tweet_consumption_enabled: true,
      tweet_awards_web_tipping_enabled: false,
      responsive_web_grok_show_grok_translated_post: false,
      responsive_web_grok_analysis_button_from_backend: true,
      creator_subscriptions_quote_tweet_preview_enabled: false,
      freedom_of_speech_not_reach_fetch_enabled: true,
      standardized_nudges_misinfo: true,
      tweet_with_visibility_results_prefer_gql_limited_actions_policy_enabled: true,
      longform_notetweets_rich_text_read_enabled: true,
      longform_notetweets_inline_media_enabled: true,
      responsive_web_grok_image_annotation_enabled: true,
      responsive_web_grok_imagine_annotation_enabled: true,
      responsive_web_grok_community_note_auto_translation_is_enabled: false,
      responsive_web_enhance_cards_enabled: false,
    }),
    fieldToggles: JSON.stringify({
      withArticlePlainText: false,
    }),
  })

  const url = new URL(
    `https://x.com/i/api/graphql/JR2gceKucIKcVNB_9JkhsA/Likes?${params.toString()}`
  )

  const response = await fetch(url, {
    headers: getXSessionHeaders(),
    method: "GET",
  })

  if (!response.ok) {
    console.error(
      `Fetch failed with status: ${response.status} ${response.statusText}`
    )
    const text = await response.text()
    console.error(`Error response body: ${text}`)
    throw new Error(`Twitter API returned ${response.status}: ${text}`)
  }

  const data = (await response.json()) as Record<string, unknown>

  if (pageCount !== undefined) {
    saveRawResponse(data, pageCount)
  }

  if (data.errors) {
    console.error(
      `Twitter API returned errors:`,
      JSON.stringify(data.errors, null, 2)
    )
    const errors = data.errors as Array<any>
    throw new Error(`Twitter API returned errors: ${JSON.stringify(errors[0])}`)
  }

  const entries =
    (get(data, "data.user.result.timeline.timeline.instructions[0].entries") as
      | Array<LikeEntry>
      | undefined) ?? []

  return { data, entries }
}

type ExtractedTweet = {
  id: string
  text: string
  posted_at: string | null
  screen_name: string | null
  author_name: string | null
  lang: string | null
  tags: string[]
  retweet_count: number | null
  like_count: number | null
  reply_count: number | null
  quote_count: number | null
  has_media: boolean | null
}

// X no longer returns hashtag entities on the likes timeline, so the text is
// the only place hashtags can be read from.
function parseTags(text: string): string[] {
  const tags = text.match(/#(\w+)/g) ?? []
  return [...new Set(tags.map((t) => t.slice(1).toLowerCase()))]
}

function extractTweetData(entry: LikeEntry): ExtractedTweet | null {
  const result = get(entry, "content.itemContent.tweet_results.result")
  if (!result) {
    if (entry.entryId?.startsWith("tweet-")) {
      return {
        id: entry.entryId.replace("tweet-", ""),
        text: "",
        posted_at: null,
        screen_name: null,
        author_name: null,
        lang: null,
        tags: [],
        retweet_count: null,
        like_count: null,
        reply_count: null,
        quote_count: null,
        has_media: null,
      }
    }
    return null
  }

  // Handle regular tweets and TweetWithVisibilityResults
  const tweet = result.__typename === "Tweet" ? result : result.tweet
  const id = tweet?.rest_id || tweet?.legacy?.id_str
  if (!id) return null

  const legacy = tweet?.legacy ?? {}
  // Long posts keep the full body in note_tweet; full_text is truncated.
  const text: string =
    legacy.full_text ||
    tweet?.note_tweet?.note_tweet_results?.result?.text ||
    ""

  const author = tweet?.core?.user_results?.result?.core ?? {}

  return {
    id,
    text,
    posted_at: legacy.created_at ?? null,
    screen_name: author.screen_name ?? null,
    author_name: author.name ?? null,
    lang: legacy.lang ?? null,
    tags: parseTags(text),
    retweet_count: legacy.retweet_count ?? null,
    like_count: legacy.favorite_count ?? null,
    reply_count: legacy.reply_count ?? null,
    quote_count: legacy.quote_count ?? null,
    has_media:
      (legacy.extended_entities?.media?.length ?? 0) > 0 ||
      (tweet?.entities?.media?.length ?? 0) > 0,
  }
}

function extractBottomCursor(entries: Array<LikeEntry>): string | null {
  const cursorEntry = entries.find((e) =>
    e.entryId?.startsWith("cursor-bottom-")
  )
  return cursorEntry?.content?.value || null
}

/**
 * Minimum gap between two syncs against X. Every open tab asks for a sync
 * once a minute; this keeps those asks from turning into one X request each.
 */
const SYNC_MIN_INTERVAL_SECONDS = 50

/**
 * Claims the right to sync, at most once per SYNC_MIN_INTERVAL_SECONDS across
 * every tab and server instance. A single upsert is atomic on its own, which
 * matters here: the HTTP driver gives no session to hold a lock in.
 */
async function claimSyncSlot(): Promise<boolean> {
  const sql = getSqlClient()
  const rows = await sql`
    INSERT INTO sync_state (id, last_started_at)
    VALUES (1, now())
    ON CONFLICT (id) DO UPDATE SET last_started_at = now()
      WHERE sync_state.last_started_at
        < now() - make_interval(secs => ${SYNC_MIN_INTERVAL_SECONDS})
    RETURNING id
  `
  return rows.length > 0
}

/**
 * Pulls likes newer than what is stored and saves them. Returns the ids that
 * were actually inserted, newest first. Skips the X request entirely when
 * another caller synced moments ago.
 */
export async function updateTweets(): Promise<Array<string>> {
  if (!(await claimSyncSlot())) {
    console.log("Synced recently; skipping X request.")
    return []
  }

  const sql = getSqlClient()
  const newItems: Array<ExtractedTweet> = []
  let cursor = ""
  let streak = 0
  let pageCount = 0

  while (true) {
    pageCount++
    console.log(`Fetching page ${pageCount} with cursor: ${cursor}`)

    const { entries } = await fetchLikedRawTweetIds(cursor, pageCount)
    if (entries.length === 0) break

    const pageItems = entries
      .map(extractTweetData)
      .filter((t): t is ExtractedTweet => t !== null)
    const pageIds = pageItems.map((t) => t.id)
    const stored = await sql`SELECT id FROM tweets WHERE id = ANY(${pageIds})`
    const storedIds = new Set(stored.map((r) => r.id as string))
    const seen = new Set(newItems.map((t) => t.id))

    const scan = scanLikesPage(
      pageIds,
      (id) => storedIds.has(id) || seen.has(id),
      streak
    )
    streak = scan.streak
    const fresh = new Set(scan.newIds)
    newItems.push(...pageItems.filter((t) => fresh.has(t.id)))
    if (scan.caughtUp) break

    const nextCursor = extractBottomCursor(entries)
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor

    // Safety net for an empty database or a broken stored timeline.
    if (pageCount > 5) {
      console.log("Reached safety limit of 6 pages.")
      break
    }
    await new Promise((r) => setTimeout(r, 1000))
  }

  if (newItems.length === 0) {
    console.log("No new tweets to add.")
    return []
  }

  const [latest] = await sql`SELECT max(created_at) AS at FROM tweets`
  const likedAt = likedAtTimestamps(
    newItems.length,
    new Date(),
    latest?.at ? new Date(latest.at) : null
  )
  const rows = newItems.map((item, i) => ({ ...item, created_at: likedAt[i] }))

  // One statement for the whole batch. ON CONFLICT DO NOTHING plus RETURNING
  // reports only rows this call inserted, so a race with another sync can
  // never surface an old tweet as new.
  const inserted = await sql`
    INSERT INTO tweets (
      id, text, created_at, posted_at, screen_name, author_name, lang, tags,
      retweet_count, like_count, reply_count, quote_count, has_media
    )
    SELECT
      r.id, r.text, r.created_at, r.posted_at::timestamptz, r.screen_name,
      r.author_name, r.lang,
      ARRAY(SELECT jsonb_array_elements_text(r.tags)),
      r.retweet_count, r.like_count, r.reply_count, r.quote_count, r.has_media
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
      id text, text text, created_at timestamptz, posted_at text,
      screen_name text, author_name text, lang text, tags jsonb,
      retweet_count int, like_count int, reply_count int, quote_count int,
      has_media boolean
    )
    ON CONFLICT (id) DO NOTHING
    RETURNING id, created_at
  `
  const ids = inserted
    .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
    .map((r) => r.id as string)
  console.log(`Finished updating database. Added ${ids.length} tweets.`)
  return ids
}

/** Ids of likes stored after `since`, newest first. */
export async function getTweetIdsLikedAfter(
  since: string
): Promise<Array<string>> {
  const sql = getSqlClient()
  const rows = await sql`
    SELECT id FROM tweets
    WHERE created_at > ${since}::timestamptz
    ORDER BY created_at DESC, id DESC
    LIMIT 500
  `
  return rows.map((r) => r.id as string)
}

/** Timestamp of the newest stored like, the feed's "seen up to" mark. */
export async function getLatestLikedAt(): Promise<string | null> {
  const sql = getSqlClient()
  const [row] = await sql`SELECT max(created_at) AS at FROM tweets`
  return row?.at ? new Date(row.at).toISOString() : null
}

export type TweetSearch = {
  query?: string
  author?: string
  tag?: string
  /**
   * "liked" keeps the capture order (the default, also for searches),
   * "recent" sorts by real publish time, "relevant" by search rank.
   */
  sort?: SortOrder
  /** Only tweets with photos or video. */
  media?: boolean
  /** Only tweets posted within this window, e.g. "30d". */
  since?: SinceWindow
  limit?: number
  /**
   * Embedding of the query, used as the semantic arm of a hybrid search.
   * Omitted: computed here from the free text with the configured provider.
   * null: lexical only (also what happens when no provider is configured or
   * the embedding call fails).
   */
  embedding?: QueryEmbedding | null
}

export type SearchOptions = Omit<TweetSearch, "embedding">

/** Reciprocal Rank Fusion constant. 60 is the value from the original paper. */
const RRF_K = 60

/** How many rows each arm contributes before fusion. */
const RRF_WINDOW = 50

type ResolvedSearch = {
  query: string
  tags: Array<string>
  authors: Array<string>
  media: boolean
  sinceDays: number
}

/**
 * Turns a search request into the three things the query needs.
 *
 * `#tag` and `@author` are read out of the query text, so the search box is
 * the only control the user has to touch. Explicit `tag`/`author` arguments
 * (from the URL) win over tokens found in the text.
 */
function resolveSearch(options: SearchOptions): ResolvedSearch {
  const parsed = parseSearchQuery(options.query ?? "")

  return {
    query: parsed.query,
    tags: options.tag
      ? [options.tag.toLowerCase().replace(/^#/, "")]
      : parsed.tags,
    authors: options.author
      ? [options.author.toLowerCase().replace(/^@/, "")]
      : parsed.authors,
    media: options.media === true,
    sinceDays: options.since ? SINCE_WINDOWS[options.since] : 0,
  }
}

type Sql = ReturnType<typeof getSqlClient>

/**
 * The filter part of a WHERE clause.
 *
 * Empty arrays mean "no filter": `@>` against an empty array is true for
 * every row, but `= ANY('{}')` is true for none, so both arms are guarded by
 * an explicit count check rather than relying on array semantics.
 */
function filterClause(
  sql: Sql,
  { tags, authors, media, sinceDays }: ResolvedSearch
) {
  return sql`
    (${authors.length}::int = 0 OR lower(screen_name) = ANY(${authors}::text[]))
    AND (${tags.length}::int = 0 OR tags @> ${tags}::text[])
    AND (NOT ${media}::boolean OR has_media IS TRUE)
    AND (${sinceDays}::int = 0
      OR posted_at >= now() - make_interval(days => ${sinceDays}::int))
  `
}

/**
 * Returns tweet ids for the feed.
 *
 * With no query: newest liked tweets in capture order.
 * With a query: full-text search, which — unlike the previous ILIKE '%q%' —
 * matches on whole words and can use the GIN index. If an embedding is also
 * supplied, the two result sets are fused with Reciprocal Rank Fusion so that
 * semantic matches surface alongside literal ones.
 *
 * `#tag` and `@author` anywhere in the query narrow the result to that tag or
 * author, and may be combined with free text.
 */
export async function getSavedTweetsFromDb(search: string | TweetSearch = "") {
  const sql = getSqlClient()

  const options: TweetSearch =
    typeof search === "string" ? { query: search } : (search ?? {})
  const resolved = resolveSearch(options)
  const query = resolved.query
  const limit = Math.min(options.limit ?? MAX_RESULTS, MAX_RESULTS)
  // Search results follow the chosen order too: ranking by relevance alone
  // tends to surface old, long tweets that repeat the term.
  const order =
    options.sort === "recent"
      ? sql`t.posted_at DESC NULLS LAST, t.id DESC`
      : sql`t.created_at DESC, t.id DESC`
  const byRelevance = options.sort === "relevant"

  if (!query) {
    const rows = await sql`
      SELECT id FROM tweets t
      WHERE ${filterClause(sql, resolved)}
      ORDER BY ${order}
      LIMIT ${limit}
    `
    return rows.map((row) => row.id as string)
  }

  const embedding =
    options.embedding === undefined
      ? await embedQuery(query)
      : options.embedding

  // websearch_to_tsquery accepts the same quoting and operators users already
  // know from search engines, and degrades gracefully on odd input.
  if (!embedding || embedding.vector.length === 0) {
    const rows = await sql`
      SELECT id FROM tweets t
      WHERE search_vector @@ websearch_to_tsquery('english', ${query})
        AND ${filterClause(sql, resolved)}
      ORDER BY ${
        byRelevance
          ? sql`ts_rank(search_vector, websearch_to_tsquery('english', ${query})) DESC, t.created_at DESC`
          : order
      }
      LIMIT ${limit}
    `
    return rows.map((row) => row.id as string)
  }

  const vectorLiteral = `[${embedding.vector.join(",")}]`
  // The semantic arm orders by distance and limits in the same SELECT, which
  // is the only shape the HNSW index serves; a window function over the whole
  // table would scan every row instead. Iterative scan keeps pulling index
  // candidates until the filters (author, tag, media, since) leave enough rows,
  // rather than returning a short list after post-filtering. SET LOCAL only
  // lives for this transaction, which is one HTTP round trip on Neon.
  const [, , rows] = await sql.transaction([
    // Candidate list size: must be at least RRF_WINDOW, or the index returns
    // fewer rows than asked for (pgvector's default is 40). SET takes no bind
    // parameters, hence the literal.
    sql`SET LOCAL hnsw.ef_search = 100`,
    sql`SET LOCAL hnsw.iterative_scan = relaxed_order`,
    sql`
      WITH lexical AS (
        SELECT id,
               row_number() OVER (
                 ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${query})) DESC
               ) AS rank
        FROM tweets
        WHERE search_vector @@ websearch_to_tsquery('english', ${query})
          AND ${filterClause(sql, resolved)}
        -- Ranked by relevance, only the head of each arm matters. In liked or
        -- newest order every literal match must stay: a fresh tweet that
        -- mentions the term once ranks low and would otherwise vanish.
        LIMIT ${byRelevance ? RRF_WINDOW : limit}
      ),
      nearest AS (
        SELECT id, embedding <=> ${vectorLiteral}::halfvec AS distance
        FROM tweets
        WHERE embedding IS NOT NULL
          AND embedding_model = ${embedding.model}
          AND ${filterClause(sql, resolved)}
        ORDER BY embedding <=> ${vectorLiteral}::halfvec
        LIMIT ${RRF_WINDOW}
      ),
      semantic AS (
        -- relaxed_order may return candidates slightly out of order.
        SELECT id, row_number() OVER (ORDER BY distance) AS rank FROM nearest
      ),
      fused AS (
        SELECT id, sum(1.0 / (${RRF_K} + rank)) AS score
        FROM (
          SELECT id, rank FROM lexical
          UNION ALL
          SELECT id, rank FROM semantic
        ) AS arms
        GROUP BY id
      )
      SELECT f.id
      FROM fused f
      JOIN tweets t ON t.id = f.id
      ORDER BY ${byRelevance ? sql`f.score DESC, t.created_at DESC` : order}
      LIMIT ${limit}
    `,
  ])
  return rows.map((row) => row.id as string)
}

export type DatabaseStats = {
  total: number
  authors: number
  tags: number
  withMedia: number
  firstPostedAt: string | null
  lastPostedAt: string | null
  topTags: Array<{ tag: string; count: number }>
  topAuthors: Array<{
    screenName: string
    authorName: string | null
    count: number
  }>
}

/**
 * Whole-database numbers for the overview panel. Independent of the current
 * search on purpose: it describes the collection, not the result set.
 */
export async function getDatabaseStats(limit = 10): Promise<DatabaseStats> {
  const sql = getSqlClient()
  const [totals, topTags, topAuthors] = await Promise.all([
    sql`
      SELECT count(*)::int AS total,
             count(DISTINCT screen_name)::int AS authors,
             count(*) FILTER (WHERE has_media)::int AS with_media,
             min(posted_at) AS first_posted_at,
             max(posted_at) AS last_posted_at,
             (SELECT count(DISTINCT tag)::int FROM tweets, unnest(tags) AS tag) AS tags
      FROM tweets
    `,
    sql`
      SELECT tag, count(*)::int AS count
      FROM tweets, unnest(tags) AS tag
      GROUP BY tag
      ORDER BY count DESC, tag
      LIMIT ${limit}
    `,
    sql`
      SELECT screen_name, max(author_name) AS author_name, count(*)::int AS count
      FROM tweets
      WHERE screen_name IS NOT NULL
      GROUP BY screen_name
      ORDER BY count DESC, screen_name
      LIMIT ${limit}
    `,
  ])
  const row = totals[0] ?? {}
  const iso = (value: unknown) =>
    value == null ? null : new Date(value as string).toISOString()
  return {
    total: row.total ?? 0,
    authors: row.authors ?? 0,
    tags: row.tags ?? 0,
    withMedia: row.with_media ?? 0,
    firstPostedAt: iso(row.first_posted_at),
    lastPostedAt: iso(row.last_posted_at),
    topTags: topTags.map((r) => ({
      tag: r.tag as string,
      count: r.count as number,
    })),
    topAuthors: topAuthors.map((r) => ({
      screenName: r.screen_name as string,
      authorName: (r.author_name as string | null) ?? null,
      count: r.count as number,
    })),
  }
}
