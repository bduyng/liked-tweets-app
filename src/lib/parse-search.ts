/**
 * Splits a raw search string into free text, hashtag filters and author
 * filters.
 *
 * The search box is the only surface, so `#p5js` and `@matharium` are read
 * out of the query itself rather than from separate controls. Anything left
 * over is ordinary full-text search.
 */

export type ParsedSearch = {
  /** Free text with the #tag and @author tokens removed. */
  query: string
  /** Hashtags, lowercased, without the leading '#'. */
  tags: Array<string>
  /** Handles, lowercased, without the leading '@'. */
  authors: Array<string>
}

// X handles are 1-15 characters of [A-Za-z0-9_]. The lookahead is what keeps
// "@foo-bar" from being read as the handle "foo" — '-' cannot appear in a
// handle, so that token is not a handle at all and stays in the free text.
const HANDLE_PATTERN = /@([A-Za-z0-9_]{1,15})(?![A-Za-z0-9_-])/g

// Hashtags may be any unicode letters, digits or underscores. The character
// class stops at punctuation, so "#p5js," correctly yields just "p5js".
const TAG_PATTERN = /#([\p{L}\p{N}_]+)/gu

export function parseSearchQuery(raw: string): ParsedSearch {
  const tags = new Set<string>()
  const authors = new Set<string>()

  // Hashtags are stripped first so that a stray '@' inside a hashtag body
  // cannot be mistaken for a mention.
  const withoutTags = raw.replace(TAG_PATTERN, (_match, tag: string) => {
    tags.add(tag.toLowerCase())
    return " "
  })

  const withoutAuthors = withoutTags.replace(
    HANDLE_PATTERN,
    (_match, handle: string) => {
      authors.add(handle.toLowerCase())
      return " "
    }
  )

  return {
    query: withoutAuthors.replace(/\s+/g, " ").trim(),
    tags: [...tags],
    authors: [...authors],
  }
}

/**
 * Adds a `#tag` or `@author` token to a raw search string, or removes it when
 * the search already filters on it. Matching is case-insensitive, like the
 * filter itself, so `#GameDev` toggles off a typed `#gamedev`.
 */
export function toggleSearchToken(
  raw: string,
  kind: "tag" | "author",
  value: string
): string {
  const name = value.toLowerCase().replace(/^[#@]/, "")
  const parsed = parseSearchQuery(raw)
  const active = kind === "tag" ? parsed.tags : parsed.authors

  if (!active.includes(name)) {
    const prefix = kind === "tag" ? "#" : "@"
    return [raw.trim(), `${prefix}${name}`].filter(Boolean).join(" ")
  }

  const pattern = kind === "tag" ? TAG_PATTERN : HANDLE_PATTERN
  return raw
    .replace(pattern, (match, token: string) =>
      token.toLowerCase() === name ? " " : match
    )
    .replace(/\s+/g, " ")
    .trim()
}
