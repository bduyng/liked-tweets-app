/**
 * Feed filters shared by the URL, the filter panel and the server query.
 * Kept free of server imports so client code can use it.
 */

/** Posted-date windows, in days. */
export const SINCE_WINDOWS = { "7d": 7, "30d": 30, "365d": 365 } as const
export type SinceWindow = keyof typeof SINCE_WINDOWS

export function parseSinceWindow(value: unknown): SinceWindow | undefined {
  return typeof value === "string" && Object.hasOwn(SINCE_WINDOWS, value)
    ? (value as SinceWindow)
    : undefined
}
