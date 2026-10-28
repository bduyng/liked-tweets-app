"use client"

import { useVirtualizer } from "@tanstack/react-virtual"
import type { VirtualItem } from "@tanstack/react-virtual"
import * as React from "react"
import { SafeTweet } from "@/components/safe-tweet"

interface TweetListProps {
  tweetIds: Array<string>
  onLoadMore?: () => void
  hasMore?: boolean
  isLoadingMore?: boolean
  /** Offset to restore on mount, so a remount lands where the user left off. */
  initialOffset?: number
  /** Reports the live scroll offset so the owner can snapshot it. */
  onScrollOffsetChange?: (offset: number) => void
}

export interface TweetListHandle {
  scrollToTop: () => void
  getScrollOffset: () => number
  scrollToOffset: (offset: number, behavior?: ScrollBehavior) => void
}

const LOADER_KEY = "loader-row"
const DEFAULT_ESTIMATE = 320

function isLoaderIndex(index: number, tweetCount: number) {
  return index >= tweetCount
}

export const TweetList = React.forwardRef<TweetListHandle, TweetListProps>(
  function TweetList(
    {
      tweetIds,
      onLoadMore,
      hasMore,
      isLoadingMore,
      initialOffset,
      onScrollOffsetChange,
    },
    ref
  ) {
    const parentRef = React.useRef<HTMLDivElement>(null)
    const tweetCount = tweetIds.length
    const showLoaderRow = hasMore === true
    const count = tweetCount + (showLoaderRow ? 1 : 0)

    // Real measured heights, keyed by tweet id, shared for the life of the
    // component. A row that scrolls back into view is re-created from the
    // skeleton, but it is *reserved* its real height immediately — so it never
    // re-measures as a placeholder and collapses the rows beneath it.
    const measuredHeightsRef = React.useRef(new Map<string, number>())

    const getItemKey = React.useCallback(
      (index: number) =>
        isLoaderIndex(index, tweetCount) ? LOADER_KEY : tweetIds[index],
      [tweetCount, tweetIds]
    )

    const estimateSize = React.useCallback(
      (index: number) => {
        const key = getItemKey(index)
        return measuredHeightsRef.current.get(key) ?? DEFAULT_ESTIMATE
      },
      [getItemKey]
    )

    // Keyed by tweet id, not index. When newer tweets are prepended the
    // indexes shift, and index keys would make React remount every row —
    // throwing away measurements and causing the scroll position to lurch.
    const virtualizer = useVirtualizer({
      count,
      getScrollElement: () => parentRef.current,
      estimateSize,
      overscan: 6,
      getItemKey,
      initialOffset: initialOffset ?? 0,
    })

    // `shouldAdjustScrollPositionOnItemSizeChange` is an instance property,
    // not a constructor option.
    //
    // The built-in predicate skips compensation while scrolling backward
    // ("items jump while scrolling up"), which is exactly the symptom here:
    // a row above the fold finishes loading and grows, every row below it
    // slides, and the reader sees the feed lurch under their finger.
    //
    // The compensation is applied during the gesture too. Only rows entirely
    // above the viewport qualify — those grow away from the reader, so their
    // height change must be absorbed by the offset or the content they are
    // reading visibly shifts.
    React.useLayoutEffect(() => {
      virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (
        item: VirtualItem,
        delta: number
      ) => {
        if (delta === 0) return false
        const scrollEl = parentRef.current
        if (!scrollEl) return false
        return item.start + item.size <= scrollEl.scrollTop
      }
    }, [virtualizer])

    const virtualItems = virtualizer.getVirtualItems()
    const lastIndex = virtualItems[virtualItems.length - 1]?.index ?? -1

    // Persist each row's real height so a later remount reserves the right
    // space up front instead of collapsing to the skeleton's height. Written
    // to a ref with no re-render: `estimateSize` reads it lazily, and letting
    // this trigger a render would loop with the measurement pass.
    React.useEffect(() => {
      const cache = virtualizer.itemSizeCache
      cache.forEach((size, key) => {
        if (typeof key === "string" && key !== LOADER_KEY) {
          measuredHeightsRef.current.set(key, size)
        }
      })
    }, [virtualizer, virtualItems])

    // Restore the saved offset once the scroll element exists. Reading it
    // during render is too early — the ref is still null on first paint.
    const didRestoreRef = React.useRef(false)
    React.useEffect(() => {
      if (didRestoreRef.current) return
      const el = parentRef.current
      if (!el || initialOffset == null) return
      didRestoreRef.current = true
      if (initialOffset > 0) {
        virtualizer.scrollToOffset(initialOffset, { behavior: "instant" })
        onScrollOffsetChange?.(initialOffset)
      }
    }, [initialOffset, virtualizer, onScrollOffsetChange])

    React.useEffect(() => {
      const el = parentRef.current
      if (!el || !onScrollOffsetChange) return
      const handleScroll = () => onScrollOffsetChange(el.scrollTop)
      el.addEventListener("scroll", handleScroll, { passive: true })
      return () => el.removeEventListener("scroll", handleScroll)
    }, [onScrollOffsetChange])

    // Depend on the resolved index, not the `virtualItems` array identity,
    // so a re-render triggered by measurement cannot re-fire the fetch.
    React.useEffect(() => {
      if (lastIndex < 0) return
      if (
        lastIndex >= tweetCount - 1 &&
        hasMore &&
        !isLoadingMore &&
        onLoadMore
      ) {
        onLoadMore()
      }
    }, [lastIndex, tweetCount, hasMore, isLoadingMore, onLoadMore])

    React.useImperativeHandle(
      ref,
      () => ({
        scrollToTop: () => {
          parentRef.current?.scrollTo({ top: 0, behavior: "instant" })
        },
        getScrollOffset: () => parentRef.current?.scrollTop ?? 0,
        scrollToOffset: (offset, behavior = "instant") => {
          parentRef.current?.scrollTo({ top: offset, behavior })
        },
      }),
      []
    )

    return (
      <div
        ref={parentRef}
        className="h-full w-full overflow-y-auto overscroll-contain py-2"
      >
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: "100%",
            position: "relative",
          }}
        >
          {virtualItems.map((virtualItem) => {
            const isLoaderRow = isLoaderIndex(virtualItem.index, tweetCount)
            const tweetId = tweetIds[virtualItem.index]

            return (
              <div
                key={virtualItem.key}
                data-index={virtualItem.index}
                ref={virtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${virtualItem.start}px)`,
                }}
              >
                <div className="mx-auto max-w-xl px-4">
                  {isLoaderRow ? (
                    <TweetSkeleton isLoading />
                  ) : (
                    <div className="w-full [&_.react-tweet-theme]:!my-2">
                      <SafeTweet id={tweetId} fallback={<TweetSkeleton />} />
                    </div>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }
)

/**
 * Skeleton shaped like a tweet.
 *
 * The height is the whole point. A virtualized row is measured from whatever
 * this renders and re-measured when the tweet resolves. Real tweets in this
 * feed measure 400-950px (text, media, quoted tweets all differ), so a compact
 * skeleton makes every row jump by several hundred pixels on load — and when
 * that happens above the fold, every row below it slides. Reserving a
 * realistic height keeps the correction small and keeps it local.
 */
function TweetSkeleton({ isLoading = false }: { isLoading?: boolean }) {
  return (
    <div
      aria-hidden={isLoading ? undefined : true}
      className="flex min-h-[420px] flex-col gap-3 py-3"
      data-testid="tweet-skeleton"
    >
      <div className="flex items-center gap-2">
        <div className="size-10 shrink-0 animate-pulse rounded-full bg-muted" />
        <div className="flex flex-1 items-center gap-2">
          <div className="h-3 w-28 animate-pulse rounded-full bg-muted" />
          <div className="h-3 w-16 animate-pulse rounded-full bg-muted/60" />
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-2">
        <div className="h-3 w-full animate-pulse rounded-full bg-muted/80" />
        <div className="h-3 w-11/12 animate-pulse rounded-full bg-muted/80" />
        <div className="h-3 w-3/4 animate-pulse rounded-full bg-muted/80" />
        <div className="mt-2 aspect-video w-full animate-pulse rounded-xl bg-muted/60" />
      </div>
    </div>
  )
}
