import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { spawnSync } from "node:child_process"

type ParsedRequest = {
  headers: Record<string, string>
}

const REQUIRED_VARS = [
  "X_AUTHORIZATION_BEARER",
  "X_GUEST_ID",
  "X_KDT",
  "X_AUTH_TOKEN",
  "X_CT0",
  "X_TWID",
] as const

function normalizeHeaderName(name: string) {
  return name.trim().toLowerCase()
}

function stripQuotes(value: string) {
  const trimmed = value.trim()
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

function parseCookie(cookieHeader: string) {
  const parts = cookieHeader
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)
  const kv = new Map<string, string>()
  for (const part of parts) {
    const idx = part.indexOf("=")
    if (idx === -1) continue
    const key = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    kv.set(key, stripQuotes(value))
  }
  return kv
}

function extractBalancedBlock(text: string, openBraceIndex: number): string {
  let depth = 0
  let inString: '"' | "'" | null = null
  let escape = false

  for (let i = openBraceIndex; i < text.length; i++) {
    const char = text[i]

    if (inString) {
      if (escape) {
        escape = false
        continue
      }
      if (char === "\\") {
        escape = true
        continue
      }
      if (char === inString) {
        inString = null
      }
      continue
    }

    if (char === '"' || char === "'") {
      inString = char
      continue
    }

    if (char === "{") depth++
    if (char === "}") {
      depth--
      if (depth === 0) {
        return text.slice(openBraceIndex + 1, i)
      }
    }
  }

  throw new Error("Could not find closing brace for headers object")
}

function extractHeaderValue(
  text: string,
  headerName: string
): string | undefined {
  const escaped = headerName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const keyPattern = `(?:["']${escaped}["']|${escaped})`

  // Same line: key: "value" | key: 'value' | "key": "value"
  const inlineQuoted = new RegExp(
    `${keyPattern}\\s*:\\s*(["'])([\\s\\S]*?)\\1`,
    "im"
  )
  const inlineMatch = text.match(inlineQuoted)
  if (inlineMatch) return inlineMatch[2].trim()

  // Next line quoted value (Chrome copy-as-fetch): key:\n    "value"
  const multilineQuoted = new RegExp(
    `${keyPattern}\\s*:\\s*\\n\\s*(["'])([\\s\\S]*?)\\1`,
    "im"
  )
  const multilineMatch = text.match(multilineQuoted)
  if (multilineMatch) return multilineMatch[2].trim()

  return undefined
}

function parseHeadersBlock(headersBlock: string): Record<string, string> {
  const headers: Record<string, string> = {}

  // Simple same-line entries: accept: "*/*" or "accept-language": "en-US"
  const inlineRegex =
    /(?:^|[,{]\s*)(?:(["'])([A-Za-z0-9_-]+)\1|([A-Za-z0-9_-]+))\s*:\s*(["'])([\s\S]*?)\4\s*(?=[,}\n]|$)/gm

  let match: RegExpExecArray | null
  while ((match = inlineRegex.exec(headersBlock)) !== null) {
    const key = (match[2] ?? match[3] ?? "").trim()
    const value = (match[5] ?? "").trim()
    if (!key) continue
    headers[normalizeHeaderName(key)] = value
  }

  return headers
}

function parseFetchSnippet(text: string): ParsedRequest {
  const headersStart = text.match(/["']?headers["']?\s*:\s*\{/im)
  if (!headersStart || headersStart.index === undefined) {
    throw new Error(`Could not find "headers: { ... }" in pasted fetch snippet`)
  }

  const openBraceIndex = headersStart.index + headersStart[0].length - 1
  const headersBlock = extractBalancedBlock(text, openBraceIndex)
  const headers = parseHeadersBlock(headersBlock)

  // Chrome often puts long values on the next line; regex block parse misses these.
  const criticalHeaders = [
    "cookie",
    "authorization",
    "x-csrf-token",
    "accept",
    "accept-language",
    "content-type",
    "user-agent",
    "referer",
    "origin",
  ] as const

  for (const name of criticalHeaders) {
    const value = extractHeaderValue(text, name)
    if (value) headers[name] = value
  }

  if (!headers.cookie) {
    throw new Error(`Missing "cookie" header in pasted request`)
  }

  if (Object.keys(headers).length === 0) {
    throw new Error(
      `Found headers block but could not parse any header entries`
    )
  }

  return { headers }
}

function buildEnvFromRequest(req: ParsedRequest) {
  const h = req.headers
  const cookie = h["cookie"]
  if (!cookie) {
    throw new Error(`Missing "cookie" header in pasted request`)
  }

  const cookieKv = parseCookie(cookie)
  const guestId = cookieKv.get("guest_id")
  const kdt = cookieKv.get("kdt")
  const authToken = cookieKv.get("auth_token")
  const ct0 = cookieKv.get("ct0")
  const twid = cookieKv.get("twid")
  const lang = cookieKv.get("lang") ?? "en"

  const authorization = h["authorization"]
  if (!authorization) {
    throw new Error(`Missing "authorization" header in pasted request`)
  }

  const csrf = h["x-csrf-token"] ?? ct0
  if (!csrf) {
    throw new Error(`Missing "x-csrf-token" header and "ct0" cookie`)
  }

  const env: Record<string, string> = {
    X_AUTHORIZATION_BEARER: authorization,
    X_GUEST_ID: guestId ?? "",
    X_KDT: kdt ?? "",
    X_AUTH_TOKEN: authToken ?? "",
    X_CT0: csrf,
    X_TWID: twid ?? "",
    X_LANG: lang,
  }

  const optional: Record<string, string | undefined> = {
    X_ACCEPT: h["accept"],
    X_ACCEPT_LANGUAGE: h["accept-language"],
    X_CONTENT_TYPE: h["content-type"],
    X_USER_AGENT: h["user-agent"],
    X_REFERER: h["referer"],
    X_ORIGIN: h["origin"],
  }

  for (const [k, v] of Object.entries(optional)) {
    if (v) env[k] = v
  }

  for (const name of REQUIRED_VARS) {
    if (!env[name] || !env[name].trim()) {
      throw new Error(
        `Cookie missing required value for ${name}. Ensure cookie includes guest_id, kdt, auth_token, ct0, twid`
      )
    }
  }

  // Normalize/trims to prevent Vercel newline issues.
  for (const [k, v] of Object.entries(env)) {
    env[k] = v.trim()
  }

  return env
}

function upsertDotEnv(path: string, patch: Record<string, string>) {
  let existing = ""
  try {
    existing = readFileSync(path, "utf8")
  } catch {
    existing = ""
  }

  const lines = existing.split(/\r?\n/)
  const out: Array<string> = []
  const seen = new Set<string>()

  for (const line of lines) {
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/)
    if (!match) {
      out.push(line)
      continue
    }
    const key = match[1]
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      out.push(`${key}=${JSON.stringify(patch[key])}`)
      seen.add(key)
    } else {
      out.push(line)
    }
  }

  for (const [key, value] of Object.entries(patch)) {
    if (seen.has(key)) continue
    out.push(`${key}=${JSON.stringify(value)}`)
  }

  // remove trailing empty lines, then ensure file ends with newline
  while (out.length > 0 && out[out.length - 1] === "") out.pop()
  writeFileSync(path, `${out.join("\n")}\n`)
}

function vercelUpsert(envName: string, value: string, target: string) {
  spawnSync("vercel", ["env", "rm", envName, target, "--yes"], {
    stdio: "ignore",
  })

  const add = spawnSync("vercel", ["env", "add", envName, target], {
    input: value,
    encoding: "utf8",
    stdio: ["pipe", "ignore", "pipe"],
  })

  if (add.status !== 0) {
    throw new Error(
      `Failed to set ${envName} on Vercel (${target}): ${add.stderr}`
    )
  }
}

function readStdin(): Promise<string> {
  return new Promise((resolvePromise) => {
    let data = ""
    process.stdin.setEncoding("utf8")
    process.stdin.on("data", (chunk) => {
      data += chunk
    })
    process.stdin.on("end", () => resolvePromise(data))
  })
}

function parseArgs(argv: Array<string>) {
  const args = new Map<string, string | boolean>()
  const rest: Array<string> = []

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === "--local") args.set("local", true)
    else if (a === "--prod") args.set("prod", true)
    else if (a === "--both") args.set("both", true)
    else if (a === "--target") args.set("target", argv[++i] ?? "")
    else if (a === "--env-file") args.set("envFile", argv[++i] ?? "")
    else if (a === "--input") args.set("input", argv[++i] ?? "")
    else rest.push(a)
  }

  return { args, rest }
}

async function main() {
  const { args } = parseArgs(process.argv.slice(2))

  const envFile = (args.get("envFile") as string) || ".env"
  const target = ((args.get("target") as string) || "production").trim()

  const doLocal =
    Boolean(args.get("local")) || Boolean(args.get("both")) || !args.get("prod")
  const doProd = Boolean(args.get("prod")) || Boolean(args.get("both"))

  const inputPath = (args.get("input") as string) || ""
  const inputText = inputPath
    ? readFileSync(resolve(process.cwd(), inputPath), "utf8")
    : await readStdin()

  if (!inputText.trim()) {
    throw new Error(
      "No input provided. Pipe a fetch(...) snippet to stdin or pass --input path/to/snippet.txt"
    )
  }

  const req = parseFetchSnippet(inputText)
  const env = buildEnvFromRequest(req)

  if (doLocal) {
    upsertDotEnv(resolve(process.cwd(), envFile), env)
    console.log(`Updated ${envFile}`)
  }

  if (doProd) {
    for (const [k, v] of Object.entries(env)) {
      vercelUpsert(k, v, target)
      console.log(`Updated ${k} on Vercel (${target})`)
    }
    console.log(
      "Done. Trigger a new Vercel deployment to apply runtime env changes."
    )
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err)
  console.error(message)
  process.exit(1)
})
