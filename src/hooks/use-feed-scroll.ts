import * as React from "react"
import type { TweetListHandle } from "@/components/tweet-list"

/**
 * Scroll position of the feed.
 *
 * The offset survives the list unmounting, so returning to the feed restores
 * the reader's place. A new `query` is a new result set, so it starts at the
 * top and drops the old offset; the first render is the restore path, not a
 * new query.
 *
 * `scrollToTopAfterReload` jumps to the top once the reloaded `tweetIds`
 * arrive: the list anchors on the current first row when rows are prepended,
 * so scrolling before the new ids land would leave the reader below them.
 */
export function useFeedScroll({
  query,
  tweetIds,
}: {
  query: string
  tweetIds: ReadonlyArray<string>
}) {
  const listRef = React.useRef<TweetListHandle>(null)
  const offsetRef = React.useRef(0)
  const lastQueryRef = React.useRef(query)
  const scrollToTopOnLoadRef = React.useRef(false)

  const onScrollOffsetChange = React.useCallback((offset: number) => {
    offsetRef.current = offset
  }, [])

  React.useEffect(() => {
    if (lastQueryRef.current === query) return
    lastQueryRef.current = query
    offsetRef.current = 0
    listRef.current?.scrollToTop()
  }, [query])

  React.useEffect(() => {
    if (!scrollToTopOnLoadRef.current) return
    scrollToTopOnLoadRef.current = false
    // One frame for the list to lay out the prepended rows.
    const frame = requestAnimationFrame(() => {
      offsetRef.current = 0
      listRef.current?.scrollToTop()
    })
    return () => cancelAnimationFrame(frame)
  }, [tweetIds])

  const scrollToTopAfterReload = React.useCallback(() => {
    scrollToTopOnLoadRef.current = true
    listRef.current?.scrollToTop()
  }, [])

  return {
    listRef,
    initialOffset: offsetRef.current,
    onScrollOffsetChange,
    scrollToTopAfterReload,
  }
}
