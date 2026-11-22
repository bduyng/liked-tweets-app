import { describe, expect, it } from "vite-plus/test"

import { minIdForDate, parseSince, toRow } from "./hydrate-tweet"
import { splitStatements } from "../data/schema"
import { EMBED_DIMENSIONS, padVector } from "./embeddings"

describe("minIdForDate", () => {
  it("matches the timestamp encoded in a real tweet id", () => {
    // Posted 2025-05-21T10:03:32Z.
    const id = 1925130328684781908n
    const at = new Date("2025-05-21T10:03:32Z")
    expect(minIdForDate(at) <= id).toBe(true)
    expect(minIdForDate(new Date(at.getTime() + 1000)) > id).toBe(true)
  })
})

describe("parseSince", () => {
  const now = new Date("2026-11-22T00:00:00Z")
  it("goes back by days, months and years", () => {
    expect(parseSince("90d", now)?.toISOString()).toBe(
      "2026-08-24T00:00:00.000Z"
    )
    expect(parseSince("6m", now)?.toISOString()).toBe(
      "2026-05-22T00:00:00.000Z"
    )
    expect(parseSince("3y", now)?.toISOString()).toBe(
      "2023-11-22T00:00:00.000Z"
    )
    expect(parseSince("all", now)).toBeNull()
  })
  it("rejects anything else", () => {
    expect(() => parseSince("6 months", now)).toThrow()
  })
})

describe("toRow", () => {
  it("maps a syndication tweet and merges hashtags from entities and text", () => {
    const row = toRow("1", {
      text: "Shipping #React today #ui",
      created_at: "2025-05-21T10:03:32.000Z",
      lang: "en",
      user: { screen_name: "dev", name: "Dev" },
      entities: { hashtags: [{ text: "React", indices: [9, 15] }] },
      favorite_count: 3,
      conversation_count: 1,
      photos: [{}],
    } as never)
    expect(row).toEqual({
      id: "1",
      text: "Shipping #React today #ui",
      posted_at: "2025-05-21T10:03:32.000Z",
      screen_name: "dev",
      author_name: "Dev",
      lang: "en",
      tags: ["react", "ui"],
      like_count: 3,
      reply_count: 1,
      has_media: true,
    })
  })
})

describe("splitStatements", () => {
  it("keeps DO block bodies whole", () => {
    expect(
      splitStatements("SELECT 1; DO $$ BEGIN SELECT 2; END $$; SELECT 3;")
    ).toEqual(["SELECT 1", "DO $$ BEGIN SELECT 2; END $$", "SELECT 3"])
  })
})

describe("padVector", () => {
  it("pads to the column width and rejects wider vectors", () => {
    expect(padVector([1, 2])).toHaveLength(EMBED_DIMENSIONS)
    expect(() => padVector(Array(EMBED_DIMENSIONS + 1).fill(0))).toThrow()
  })
})
