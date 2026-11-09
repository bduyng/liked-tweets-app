import { describe, expect, it } from "vite-plus/test"

import { parseSearchQuery, toggleSearchToken } from "./parse-search"

describe("parseSearchQuery", () => {
  it("leaves plain text as a query", () => {
    expect(parseSearchQuery("gradient descent")).toEqual({
      query: "gradient descent",
      tags: [],
      authors: [],
    })
  })

  it("extracts a hashtag and keeps the remaining text", () => {
    expect(parseSearchQuery("#p5js generative art")).toEqual({
      query: "generative art",
      tags: ["p5js"],
      authors: [],
    })
  })

  it("extracts an author and keeps the remaining text", () => {
    expect(parseSearchQuery("@matharium koch snowflake")).toEqual({
      query: "koch snowflake",
      tags: [],
      authors: ["matharium"],
    })
  })

  it("handles tags and authors together", () => {
    expect(parseSearchQuery("#ai @wildmindai comfyui")).toEqual({
      query: "comfyui",
      tags: ["ai"],
      authors: ["wildmindai"],
    })
  })

  it("supports several tags and several authors", () => {
    expect(parseSearchQuery("#ai #ml @a_1 @b_2")).toEqual({
      query: "",
      tags: ["ai", "ml"],
      authors: ["a_1", "b_2"],
    })
  })

  it("lowercases handles and tags", () => {
    expect(parseSearchQuery("#PixelArt @Pixquare_App")).toEqual({
      query: "",
      tags: ["pixelart"],
      authors: ["pixquare_app"],
    })
  })

  it("deduplicates repeated tokens", () => {
    expect(parseSearchQuery("#ai #ai @bob @bob")).toEqual({
      query: "",
      tags: ["ai"],
      authors: ["bob"],
    })
  })

  it("strips punctuation that follows a hashtag", () => {
    expect(parseSearchQuery("love #p5js, really")).toEqual({
      query: "love , really",
      tags: ["p5js"],
      authors: [],
    })
  })

  it("does not treat a hyphenated token as a handle", () => {
    // '-' cannot appear in a handle, so this is ordinary text.
    expect(parseSearchQuery("email @foo-bar")).toEqual({
      query: "email @foo-bar",
      tags: [],
      authors: [],
    })
  })

  it("ignores handles longer than 15 characters", () => {
    expect(parseSearchQuery("@sixteencharacterhandle")).toEqual({
      query: "@sixteencharacterhandle",
      tags: [],
      authors: [],
    })
  })

  it("accepts a handle of exactly 15 characters", () => {
    expect(parseSearchQuery("@fifteencharacte")).toEqual({
      query: "",
      tags: [],
      authors: ["fifteencharacte"],
    })
  })

  it("does not read an '@' inside a hashtag body as a mention", () => {
    expect(parseSearchQuery("#c#")).toEqual({
      query: "#",
      tags: ["c"],
      authors: [],
    })
  })

  it("returns an empty query for whitespace", () => {
    expect(parseSearchQuery("   ")).toEqual({
      query: "",
      tags: [],
      authors: [],
    })
  })

  it("returns an empty query for an empty string", () => {
    expect(parseSearchQuery("")).toEqual({ query: "", tags: [], authors: [] })
  })

  it("keeps non-latin hashtags", () => {
    expect(parseSearchQuery("#日本語 test")).toEqual({
      query: "test",
      tags: ["日本語"],
      authors: [],
    })
  })
})

describe("toggleSearchToken", () => {
  it("appends a missing tag or author", () => {
    expect(toggleSearchToken("shaders", "tag", "threejs")).toBe(
      "shaders #threejs"
    )
    expect(toggleSearchToken("", "author", "Baconbrix")).toBe("@baconbrix")
  })

  it("removes a token that is already active, ignoring case", () => {
    expect(toggleSearchToken("#GameDev shaders", "tag", "gamedev")).toBe(
      "shaders"
    )
    expect(
      toggleSearchToken("expo @Baconbrix #rn", "author", "baconbrix")
    ).toBe("expo #rn")
  })
})
