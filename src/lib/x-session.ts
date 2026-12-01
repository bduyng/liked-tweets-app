const REQUIRED_X_SESSION_ENV_VARS = [
  "X_AUTHORIZATION_BEARER",
  "X_GUEST_ID",
  "X_KDT",
  "X_AUTH_TOKEN",
  "X_CT0",
  "X_TWID",
] as const

function getRequiredEnv(name: (typeof REQUIRED_X_SESSION_ENV_VARS)[number]) {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Missing X session environment variables: ${name}`)
  }
  return value
}

function getOptionalEnv(name: string, fallback: string) {
  return process.env[name]?.trim() || fallback
}

export function getXSessionHeaders(): HeadersInit {
  const missing = REQUIRED_X_SESSION_ENV_VARS.filter(
    (name) => !process.env[name]?.trim()
  )
  if (missing.length > 0) {
    throw new Error(
      `Missing X session environment variables: ${missing.join(", ")}`
    )
  }

  const authorization = getRequiredEnv("X_AUTHORIZATION_BEARER")
  const guestId = getRequiredEnv("X_GUEST_ID")
  const kdt = getRequiredEnv("X_KDT")
  const authToken = getRequiredEnv("X_AUTH_TOKEN")
  const ct0 = getRequiredEnv("X_CT0")
  const twid = getRequiredEnv("X_TWID")
  const lang = getOptionalEnv("X_LANG", "en")

  return {
    accept: getOptionalEnv("X_ACCEPT", "*/*"),
    "accept-language": getOptionalEnv("X_ACCEPT_LANGUAGE", "en-US,en;q=0.9"),
    authorization,
    "content-type": getOptionalEnv("X_CONTENT_TYPE", "application/json"),
    "user-agent": getOptionalEnv(
      "X_USER_AGENT",
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
    ),
    "x-csrf-token": ct0,
    cookie: `guest_id=${guestId}; kdt=${kdt}; auth_token=${authToken}; ct0=${ct0}; twid=${twid}; lang=${lang};`,
    Referer: getOptionalEnv("X_REFERER", "https://x.com/"),
    Origin: getOptionalEnv("X_ORIGIN", "https://x.com"),
  }
}

/** The logged-in account's numeric id, from the `twid` cookie (`u%3D<id>`). */
export function getXUserId(): string {
  const twid = decodeURIComponent(getRequiredEnv("X_TWID"))
  const id = /^u=(\d+)$/.exec(twid)?.[1]
  if (!id) throw new Error(`X_TWID is not a user id cookie: ${twid}`)
  return id
}
