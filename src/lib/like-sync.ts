/**
 * Pure pieces of the likes sync, kept apart from the X and database I/O so
 * they can be tested directly.
 */

/**
 * How many already-stored likes in a row mean we have caught up with the
 * stored timeline. One is not enough: re-liking an old tweet puts a known id
 * at the top while newer unseen likes still sit below it.
 */
export const KNOWN_STREAK_TO_STOP = 3

/**
 * Walks one page of the likes timeline (newest first) and returns the ids not
 * stored yet, plus whether the walk has caught up with the stored timeline.
 *
 * Stopping on a streak instead of one remembered "top id" keeps the sync
 * correct when that top tweet is later unliked: the id never comes back, and
 * the old loop then refetched every page and reported the whole lot as new.
 */
export function scanLikesPage(
  pageIds: ReadonlyArray<string>,
  isKnown: (id: string) => boolean,
  streak = 0
): { newIds: Array<string>; caughtUp: boolean; streak: number } {
  const newIds: Array<string> = []
  for (const id of pageIds) {
    if (isKnown(id)) {
      streak++
      if (streak >= KNOWN_STREAK_TO_STOP) {
        return { newIds, caughtUp: true, streak }
      }
    } else {
      streak = 0
      newIds.push(id)
    }
  }
  return { newIds, caughtUp: false, streak }
}

/**
 * X does not expose when a tweet was liked, so the closest real signal is
 * when the sync first saw it. The newest like of a batch gets `now`; each
 * older one steps back 1ms so the batch keeps X's order. The whole batch
 * also stays above `latestStored`, so a clock skew can never sort new likes
 * below old ones.
 *
 * Returns ISO timestamps, index-aligned with `count` likes ordered newest
 * first.
 */
export function likedAtTimestamps(
  count: number,
  now: Date,
  latestStored: Date | null
): Array<string> {
  const floor = latestStored ? latestStored.getTime() + count : 0
  const top = Math.max(now.getTime(), floor)
  return Array.from({ length: count }, (_, i) =>
    new Date(top - i).toISOString()
  )
}
