import { describe, expect, it } from "vite-plus/test"

import { likedAtTimestamps, scanLikesPage } from "./like-sync"

const known = (ids: Array<string>) => {
  const set = new Set(ids)
  return (id: string) => set.has(id)
}

describe("scanLikesPage", () => {
  it("collects new likes until a run of stored ones", () => {
    const result = scanLikesPage(
      ["n1", "n2", "a", "b", "c", "d"],
      known(["a", "b", "c", "d"])
    )
    expect(result).toEqual({ newIds: ["n1", "n2"], caughtUp: true, streak: 3 })
  })

  it("keeps going past a re-liked old tweet at the top", () => {
    const result = scanLikesPage(
      ["old", "n1", "n2", "a", "b", "c"],
      known(["old", "a", "b", "c"])
    )
    expect(result.newIds).toEqual(["n1", "n2"])
    expect(result.caughtUp).toBe(true)
  })

  it("does not need the previous top tweet to still be liked", () => {
    // "top" was unliked on X, so the page starts at what used to be second.
    const result = scanLikesPage(["n1", "b", "c", "d"], known(["b", "c", "d"]))
    expect(result).toEqual({ newIds: ["n1"], caughtUp: true, streak: 3 })
  })

  it("carries a partial streak across pages", () => {
    const first = scanLikesPage(["n1", "a", "b"], known(["a", "b", "c"]))
    expect(first).toEqual({ newIds: ["n1"], caughtUp: false, streak: 2 })
    const second = scanLikesPage(
      ["c", "x"],
      known(["a", "b", "c"]),
      first.streak
    )
    expect(second).toEqual({ newIds: [], caughtUp: true, streak: 3 })
  })
})

describe("likedAtTimestamps", () => {
  const now = new Date("2026-11-19T10:00:00.000Z")

  it("gives the newest like now and steps older ones back", () => {
    expect(likedAtTimestamps(3, now, new Date("2026-11-01T00:00:00Z"))).toEqual(
      [
        "2026-11-19T10:00:00.000Z",
        "2026-11-19T09:59:59.999Z",
        "2026-11-19T09:59:59.998Z",
      ]
    )
  })

  it("stays above a stored timestamp that is ahead of the clock", () => {
    const ahead = new Date("2026-11-19T11:00:00.000Z")
    const stamps = likedAtTimestamps(2, now, ahead)
    expect(stamps.every((s) => new Date(s) > ahead)).toBe(true)
    expect(stamps[0] > stamps[1]).toBe(true)
  })
})
