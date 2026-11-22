/**
 * Pure helpers for scripts/hydrate.ts, kept here so they can be tested
 * without loading react-tweet's runtime.
 */
import type { Tweet } from "react-tweet/api"

/** Twitter's snowflake epoch, in ms. */
const TWITTER_EPOCH = 1288834974657n

/** Smallest tweet id posted at or after `date`. */
export function minIdForDate(date: Date): bigint {
  return (BigInt(date.getTime()) - TWITTER_EPOCH) << 22n
}

/** "6m", "3y", "90d" → the date that far back from `now`; "all" → null. */
export function parseSince(value: string, now = new Date()): Date | null {
  if (value === "all") return null
  const match = /^(\d+)([dmy])$/.exec(value)
  if (!match) throw new Error(`--since must look like 90d, 6m, 3y or all`)
  const amount = Number(match[1])
  const date = new Date(now)
  if (match[2] === "d") date.setUTCDate(date.getUTCDate() - amount)
  if (match[2] === "m") date.setUTCMonth(date.getUTCMonth() - amount)
  if (match[2] === "y") date.setUTCFullYear(date.getUTCFullYear() - amount)
  return date
}

export type HydratedRow = {
  id: string
  text: string
  posted_at: string | null
  screen_name: string | null
  author_name: string | null
  lang: string | null
  tags: Array<string>
  like_count: number | null
  reply_count: number | null
  has_media: boolean
}

/** Maps a syndication tweet onto the columns the backfill also writes. */
export function toRow(id: string, tweet: Tweet): HydratedRow {
  const hashtags = tweet.entities?.hashtags?.map((h) => h.text) ?? []
  const fromText = tweet.text.match(/#(\w+)/g)?.map((t) => t.slice(1)) ?? []
  return {
    id,
    text: tweet.text,
    posted_at: tweet.created_at ?? null,
    screen_name: tweet.user?.screen_name ?? null,
    author_name: tweet.user?.name ?? null,
    lang: tweet.lang ?? null,
    tags: [...new Set([...hashtags, ...fromText].map((t) => t.toLowerCase()))],
    like_count: tweet.favorite_count ?? null,
    reply_count: tweet.conversation_count ?? null,
    has_media:
      (tweet.mediaDetails?.length ?? 0) > 0 ||
      (tweet.photos?.length ?? 0) > 0 ||
      tweet.video != null,
  }
}
