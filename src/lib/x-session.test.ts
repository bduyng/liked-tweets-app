import { afterEach, describe, expect, it, vi } from "vite-plus/test"

import { getXSessionHeaders, getXUserId } from "./x-session"

describe("getXSessionHeaders", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("builds X request headers from server environment variables", () => {
    vi.stubEnv("X_AUTHORIZATION_BEARER", "Bearer test-bearer")
    vi.stubEnv("X_GUEST_ID", "v1%3Aguest")
    vi.stubEnv("X_KDT", "test-kdt")
    vi.stubEnv("X_AUTH_TOKEN", "test-auth-token")
    vi.stubEnv("X_CT0", "test-ct0")
    vi.stubEnv("X_TWID", "u%3D123")

    expect(getXSessionHeaders()).toMatchObject({
      authorization: "Bearer test-bearer",
      "x-csrf-token": "test-ct0",
      cookie:
        "guest_id=v1%3Aguest; kdt=test-kdt; auth_token=test-auth-token; ct0=test-ct0; twid=u%3D123; lang=en;",
    })
  })

  it("trims hosted environment values before composing headers", () => {
    vi.stubEnv("X_AUTHORIZATION_BEARER", "Bearer test-bearer\n")
    vi.stubEnv("X_GUEST_ID", "v1%3Aguest\n")
    vi.stubEnv("X_KDT", "test-kdt\n")
    vi.stubEnv("X_AUTH_TOKEN", "test-auth-token\n")
    vi.stubEnv("X_CT0", "test-ct0\n")
    vi.stubEnv("X_TWID", "u%3D123\n")
    vi.stubEnv("X_LANG", "en\n")

    expect(getXSessionHeaders()).toMatchObject({
      authorization: "Bearer test-bearer",
      "x-csrf-token": "test-ct0",
      cookie:
        "guest_id=v1%3Aguest; kdt=test-kdt; auth_token=test-auth-token; ct0=test-ct0; twid=u%3D123; lang=en;",
    })
  })

  it("throws when required X session environment variables are missing", () => {
    for (const name of [
      "X_AUTHORIZATION_BEARER",
      "X_GUEST_ID",
      "X_KDT",
      "X_AUTH_TOKEN",
      "X_CT0",
      "X_TWID",
    ]) {
      vi.stubEnv(name, "")
    }

    expect(() => getXSessionHeaders()).toThrow(
      "Missing X session environment variables"
    )
  })
})

describe("getXUserId", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("reads the numeric id from the encoded twid cookie", () => {
    vi.stubEnv("X_TWID", "u%3D2446856382\n")
    expect(getXUserId()).toBe("2446856382")
  })

  it("rejects a twid that is not a user id", () => {
    vi.stubEnv("X_TWID", "garbage")
    expect(() => getXUserId()).toThrow("X_TWID")
  })
})
