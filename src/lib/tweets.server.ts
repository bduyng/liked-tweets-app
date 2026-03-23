import { getSqlClient } from "@/data/db"
import { get } from "es-toolkit/compat"
import { writeFileSync } from "fs"
import { join } from "path"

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

export async function fetchLikedRawTweetIds(
  cursor: string = "",
  pageCount?: number
) {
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
    headers: {
      accept: "*/*",
      "accept-language": "en-US,en;q=0.9",
      authorization:
        "Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA",
      "content-type": "application/json",
      "user-agent":
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
      "x-csrf-token":
        "REDACTED",
      cookie:
        "guest_id=REDACTED; kdt=REDACTED; auth_token=REDACTED; ct0=REDACTED; twid=u%3D2446856382; lang=en;",
      Referer: "https://x.com/bduyng/likes",
      Origin: "https://x.com",
    },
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
    const errors = data.errors as any[]
    throw new Error(`Twitter API returned errors: ${JSON.stringify(errors[0])}`)
  }

  const entries =
    (get(data, "data.user.result.timeline.timeline.instructions[0].entries") as
      | LikeEntry[]
      | undefined) ?? []

  return { data, entries }
}

export function extractTweetData(
  entry: LikeEntry
): { id: string; text: string } | null {
  const result = get(entry, "content.itemContent.tweet_results.result")
  if (!result) {
    if (entry.entryId?.startsWith("tweet-")) {
      return { id: entry.entryId.replace("tweet-", ""), text: "" }
    }
    return null
  }

  // Handle regular tweets and TweetWithVisibilityResults
  const tweet = result.__typename === "Tweet" ? result : result.tweet
  const id = tweet?.rest_id || tweet?.legacy?.id_str

  const screenName = tweet?.core?.user_results?.result?.core?.screen_name
  const fullText = tweet?.legacy?.full_text

  let text = ""
  if (screenName && fullText) {
    text = `@${screenName}:${fullText}`
  }

  return id ? { id, text } : null
}

function extractBottomCursor(entries: LikeEntry[]): string | null {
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
  let allNewIds: string[] = []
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

      const pageItems: { id: string; text: string }[] = []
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
            INSERT INTO tweets (id, text, created_at) 
            VALUES (${item.id}, ${item.text}, ${timestampStr}) 
            ON CONFLICT (id) DO UPDATE SET text = EXCLUDED.text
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

export async function getSavedTweetsFromDb(query: string = "") {
  const sql = getSqlClient()
  let rows: any[]
  if (query) {
    const searchPattern = `%${query}%`
    rows = await sql`
      SELECT id FROM tweets 
      WHERE text ILIKE ${searchPattern} 
      ORDER BY created_at DESC, id DESC
    `
  } else {
    rows = await sql`SELECT id FROM tweets ORDER BY created_at DESC, id DESC`
  }
  return rows.map((row) => row.id as string)
}

export async function fetchFirst10PagesRaw() {
  let cursor = ""
  for (let i = 1; i <= 10; i++) {
    console.log(`Fetching raw page ${i}...`)
    const { entries } = await fetchLikedRawTweetIds(cursor, i)
    const nextCursor = extractBottomCursor(entries)
    if (!nextCursor || nextCursor === cursor) break
    cursor = nextCursor
    await new Promise((r) => setTimeout(r, 1000))
  }
  return "Done fetching 10 pages"
}
