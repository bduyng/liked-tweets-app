import { describe, expect, it } from "vite-plus/test"

import { effectiveSort, parseSortOrder, sortOptionsFor } from "./feed-filters"

describe("parseSortOrder", () => {
  it("accepts known orders and defaults to liked", () => {
    expect(parseSortOrder("relevant")).toBe("relevant")
    expect(parseSortOrder("recent")).toBe("recent")
    expect(parseSortOrder("nope")).toBe("liked")
    expect(parseSortOrder(undefined)).toBe("liked")
  })
})

describe("relevance needs free text", () => {
  it("offers relevance only when there is text to rank", () => {
    expect(sortOptionsFor("react")).toContain("relevant")
    expect(sortOptionsFor("  ")).not.toContain("relevant")
  })

  it("falls back to liked order without text", () => {
    expect(effectiveSort("relevant", "")).toBe("liked")
    expect(effectiveSort("relevant", "react")).toBe("relevant")
    expect(effectiveSort("recent", "")).toBe("recent")
  })
})
