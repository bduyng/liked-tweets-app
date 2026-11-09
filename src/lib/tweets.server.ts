import { writeFileSync } from "node:fs"
import { join } from "node:path"

import { get } from "es-toolkit/compat"

import { getXSessionHeaders } from "./x-session"
import { getSqlClient } from "@/data/db"
import { parseSearchQuery } from "./parse-search"
import { SINCE_WINDOWS } from "./feed-filters"
import type { SinceWindow } from "./feed-filters"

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

function saveRawResponse(data: any, pageCount: number) {
  try {
    const filePath = join(
      process.cwd(),
      "raw",
      `response-page-${pageCount}.json`
    )
    writeFileSync(filePath, JSON.stringify(data, null, 2))
    console.log(`Saved raw response to ${filePath}`)
  } catch (error) {
    console.error(`Failed to save raw response:`, error)
  }
}

async function fetchLikedRawTweetIds(cursor: string = "", pageCount?: number) {
  const params = new URLSearchParams({
    variables: JSON.stringify({
      userId: "2446856382",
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

export async function updateTweets() {
  const sql = getSqlClient()

  // Get top stored tweet ID and its timestamp
  const latestTweet =
    await sql`SELECT id, created_at FROM tweets ORDER BY created_at DESC, id DESC LIMIT 1`
  const topId = latestTweet[0]?.id
  let lastTimestamp = latestTweet[0]?.created_at
    ? new Date(latestTweet[0].created_at)
    : new Date()

  console.log(`Top stored tweet ID: ${topId || "none"}`)

  let cursor = ""
  const allNewIds: Array<string> = []
  let foundTop = false
  let pageCount = 0

  while (true) {
    pageCount++
    console.log(`Fetching page ${pageCount} with cursor: ${cursor}`)

    try {
      const { entries } = await fetchLikedRawTweetIds(cursor, pageCount)

      if (!entries || entries.length === 0) {
        console.log("No more entries returned.")
        break
      }

      const pageItems: Array<ExtractedTweet> = []
      for (const entry of entries) {
        const tweetData = extractTweetData(entry)
        if (tweetData) {
          if (tweetData.id === topId) {
            console.log(`Reached top stored tweet ID: ${tweetData.id}`)
            foundTop = true
            break
          }
          pageItems.push(tweetData)
        }
      }

      if (pageItems.length > 0) {
        console.log(
          `Found ${pageItems.length} new tweets in this page. Saving to DB...`
        )

        // We received tweets from newest to oldest.
        // To keep the timeline moving forward, the newest (first in array) should have the largest timestamp.
        const reversedItems = [...pageItems].reverse()
        for (const item of reversedItems) {
          // Increment timestamp by 1 second to ensure uniqueness and order
          lastTimestamp = new Date(lastTimestamp.getTime() + 1000)
          const timestampStr = lastTimestamp.toISOString()

          const result = await sql`
            INSERT INTO tweets (
              id, text, created_at, posted_at, screen_name, author_name,
              lang, tags, retweet_count, like_count, reply_count, quote_count,
              has_media
            )
            VALUES (
              ${item.id}, ${item.text}, ${timestampStr}, ${item.posted_at},
              ${item.screen_name}, ${item.author_name}, ${item.lang},
              ${item.tags}, ${item.retweet_count}, ${item.like_count},
              ${item.reply_count}, ${item.quote_count}, ${item.has_media}
            )
            ON CONFLICT (id) DO UPDATE SET
              -- A re-fetch that comes back without a body must not erase what
              -- we already have, so text and its derived tags are only
              -- replaced when the new payload actually carries content.
              text          = CASE WHEN btrim(EXCLUDED.text) <> '' THEN EXCLUDED.text ELSE tweets.text END,
              tags          = CASE WHEN btrim(EXCLUDED.text) <> '' THEN EXCLUDED.tags ELSE tweets.tags END,
              posted_at     = COALESCE(EXCLUDED.posted_at, tweets.posted_at),
              screen_name   = COALESCE(EXCLUDED.screen_name, tweets.screen_name),
              author_name   = COALESCE(EXCLUDED.author_name, tweets.author_name),
              lang          = COALESCE(EXCLUDED.lang, tweets.lang),
              retweet_count = COALESCE(EXCLUDED.retweet_count, tweets.retweet_count),
              like_count    = COALESCE(EXCLUDED.like_count, tweets.like_count),
              reply_count   = COALESCE(EXCLUDED.reply_count, tweets.reply_count),
              quote_count   = COALESCE(EXCLUDED.quote_count, tweets.quote_count),
              has_media     = COALESCE(EXCLUDED.has_media, tweets.has_media)
            RETURNING id
          `
          if (result.length > 0) {
            console.log(`Saved new tweet ID: ${item.id} at ${timestampStr}`)
          }
        }
        allNewIds.push(...pageItems.map((i) => i.id))
      }

      if (foundTop) break

      const nextCursor = extractBottomCursor(entries)
      if (!nextCursor || nextCursor === cursor) {
        console.log("No more cursors available.")
        break
      }
      cursor = nextCursor
    } catch (error) {
      console.error(`Error in updateTweets at page ${pageCount}:`, error)
      throw error // Re-throw to be caught by the server function
    }

    // Safety break to prevent infinite loops during dev
    if (pageCount > 5) {
      console.log("Reached safety limit of 5 pages.")
      break
    }

    await new Promise((r) => setTimeout(r, 1000))
  }

  if (allNewIds.length === 0) {
    console.log("No new tweets to add.")
  } else {
    console.log(`Finished updating database. Added ${allNewIds.length} tweets.`)
  }

  return allNewIds
}

export type TweetSearch = {
  query?: string
  author?: string
  tag?: string
  /** "recent" sorts by real publish time; "liked" keeps the capture order. */
  sort?: "recent" | "liked"
  /** Only tweets with photos or video. */
  media?: boolean
  /** Only tweets posted within this window, e.g. "30d". */
  since?: SinceWindow
  limit?: number
  /**
   * Embedding of the query, used as the semantic arm of a hybrid search.
   * Omit it and search falls back to lexical only — the semantic half simply
   * contributes no results rather than erroring.
   */
  embedding?: Array<number> | null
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
  const limit = Math.min(options.limit ?? 5000, 5000)
  const order =
    options.sort === "recent"
      ? sql`posted_at DESC NULLS LAST, id DESC`
      : sql`created_at DESC, id DESC`

  if (!query) {
    const rows = await sql`
      SELECT id FROM tweets
      WHERE ${filterClause(sql, resolved)}
      ORDER BY ${order}
      LIMIT ${limit}
    `
    return rows.map((row) => row.id as string)
  }

  const embedding = options.embedding

  // websearch_to_tsquery accepts the same quoting and operators users already
  // know from search engines, and degrades gracefully on odd input.
  if (!embedding || embedding.length === 0) {
    const rows = await sql`
      SELECT id FROM tweets
      WHERE search_vector @@ websearch_to_tsquery('english', ${query})
        AND ${filterClause(sql, resolved)}
      ORDER BY
        ts_rank(search_vector, websearch_to_tsquery('english', ${query})) DESC,
        created_at DESC
      LIMIT ${limit}
    `
    return rows.map((row) => row.id as string)
  }

  const vectorLiteral = `[${embedding.join(",")}]`
  const rows = await sql`
    WITH lexical AS (
      SELECT id,
             row_number() OVER (
               ORDER BY ts_rank(search_vector, websearch_to_tsquery('english', ${query})) DESC
             ) AS rank
      FROM tweets
      WHERE search_vector @@ websearch_to_tsquery('english', ${query})
        AND ${filterClause(sql, resolved)}
      LIMIT ${RRF_WINDOW}
    ),
    semantic AS (
      SELECT id,
             row_number() OVER (ORDER BY embedding <=> ${vectorLiteral}::vector) AS rank
      FROM tweets
      WHERE embedding IS NOT NULL
        AND ${filterClause(sql, resolved)}
      LIMIT ${RRF_WINDOW}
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
    ORDER BY f.score DESC, t.created_at DESC
    LIMIT ${limit}
  `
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
