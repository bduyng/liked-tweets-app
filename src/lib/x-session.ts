const REQUIRED_X_SESSION_ENV_VARS = [
  "X_AUTHORIZATION_BEARER",
  "X_GUEST_ID",
  "X_KDT",
  "X_AUTH_TOKEN",
  "X_CT0",
  "X_TWID",
] as const

function getRequiredEnv(name: (typeof REQUIRED_X_SESSION_ENV_VARS)[number]) {
  const value = process.env[name]
  if (!value) {
    throw new Error(`Missing X session environment variables: ${name}`)
  }
  return value
}

export function getXSessionHeaders(): HeadersInit {
  const missing = REQUIRED_X_SESSION_ENV_VARS.filter((name) => !process.env[name])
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
  const lang = process.env.X_LANG || "en"

  return {
    accept: process.env.X_ACCEPT || "*/*",
    "accept-language": process.env.X_ACCEPT_LANGUAGE || "en-US,en;q=0.9",
    authorization,
    "content-type": process.env.X_CONTENT_TYPE || "application/json",
    "user-agent":
      process.env.X_USER_AGENT ||
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36",
    "x-csrf-token": ct0,
    cookie: `guest_id=${guestId}; kdt=${kdt}; auth_token=${authToken}; ct0=${ct0}; twid=${twid}; lang=${lang};`,
    Referer: process.env.X_REFERER || "https://x.com/bduyng/likes",
    Origin: process.env.X_ORIGIN || "https://x.com",
  }
}
