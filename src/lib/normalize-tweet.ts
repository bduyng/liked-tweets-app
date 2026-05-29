import type { TweetEntities } from "react-tweet/api"

type LooseEntities = Partial<TweetEntities> | null | undefined

function ensureEntityArray<T>(value: unknown): Array<T> {
  return Array.isArray(value) ? value : []
}

function normalizeEntities(entities: LooseEntities): TweetEntities {
  return {
    hashtags: ensureEntityArray(entities?.hashtags),
    urls: ensureEntityArray(entities?.urls),
    user_mentions: ensureEntityArray(entities?.user_mentions),
    symbols: ensureEntityArray(entities?.symbols),
    ...(Array.isArray(entities?.media) && entities.media.length > 0
      ? { media: entities.media }
      : {}),
  }
}

type TweetLike = {
  text?: string
  display_text_range?: [number, number]
  entities?: LooseEntities
  quoted_tweet?: TweetLike
}

/** Syndication API sometimes omits entity arrays; react-tweet requires iterables. */
export function normalizeTweetForEmbed<T extends TweetLike>(tweet: T): T {
  const text = tweet.text ?? ""
  let display_text_range: [number, number] = [0, text.length]
  if (Array.isArray(tweet.display_text_range)) {
    const [start, end] = tweet.display_text_range
    if (typeof start === "number" && typeof end === "number") {
      display_text_range = [start, end]
    }
  }

  const normalized = {
    ...tweet,
    text,
    display_text_range,
    entities: normalizeEntities(tweet.entities),
  }

  if (tweet.quoted_tweet) {
    normalized.quoted_tweet = normalizeTweetForEmbed(tweet.quoted_tweet)
  }

  return normalized
}
