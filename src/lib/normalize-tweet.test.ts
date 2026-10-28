import { describe, expect, it } from "vite-plus/test"

import { normalizeTweetForEmbed } from "./normalize-tweet"

describe("normalizeTweetForEmbed", () => {
  it("fills missing entity arrays required by react-tweet", () => {
    const normalized = normalizeTweetForEmbed({
      text: "hello @world",
      entities: {
        hashtags: null as unknown as undefined,
        urls: undefined,
        user_mentions: undefined,
        symbols: null as unknown as undefined,
      },
    })

    expect(normalized.entities.hashtags).toEqual([])
    expect(normalized.entities.urls).toEqual([])
    expect(normalized.entities.user_mentions).toEqual([])
    expect(normalized.entities.symbols).toEqual([])
    expect(normalized.display_text_range).toEqual([0, 12])
  })

  it("normalizes quoted tweet entities", () => {
    const normalized = normalizeTweetForEmbed({
      text: "parent",
      entities: {},
      quoted_tweet: {
        text: "child",
        entities: { hashtags: null as unknown as undefined },
      },
    })

    expect(normalized.quoted_tweet?.entities!.hashtags).toEqual([])
    expect(normalized.quoted_tweet?.display_text_range).toEqual([0, 5])
  })
})
