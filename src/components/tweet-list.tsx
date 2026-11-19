"use client"

import { LegendList } from "@legendapp/list/react"
import type { LegendListRef } from "@legendapp/list/react"
import * as React from "react"
import { SafeTweet } from "@/components/safe-tweet"

interface TweetListProps {
  tweetIds: Array<string>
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

// Real tweets in this feed measure 400-950px; the skeleton reserves 420px.
const ESTIMATED_ITEM_SIZE = 480

const keyExtractor = (tweetId: string) => tweetId

function renderTweet({ item: tweetId }: { item: string }) {
  return (
    <div className="mx-auto max-w-xl px-4">
      <div className="w-full [&_.react-tweet-theme]:!my-2">
        <SafeTweet id={tweetId} fallback={<TweetSkeleton />} />
      </div>
    </div>
  )
}

export const TweetList = React.forwardRef<TweetListHandle, TweetListProps>(
  function TweetList({ tweetIds, initialOffset, onScrollOffsetChange }, ref) {
    const listRef = React.useRef<LegendListRef>(null)

    // Rows are keyed by tweet id, so prepending newer tweets keeps every
    // mounted row. Legend List measures rows itself and, with
    // `maintainVisibleContentPosition`, absorbs size changes of rows above
    // the viewport so the feed does not lurch while tweets finish loading.

    const handleScroll = React.useCallback(
      (event: { nativeEvent: { contentOffset: { y: number } } }) => {
        onScrollOffsetChange?.(event.nativeEvent.contentOffset.y)
      },
      [onScrollOffsetChange]
    )

    React.useImperativeHandle(
      ref,
      () => ({
        // The list scrolls the window, and its offset 0 sits below the page
        // header — scroll the document itself so the header area is shown too.
        scrollToTop: () => {
          window.scrollTo({ top: 0, behavior: "instant" })
        },
        getScrollOffset: () => listRef.current?.getState().scroll ?? 0,
        scrollToOffset: (offset, behavior = "instant") => {
          void listRef.current?.scrollToOffset({
            offset,
            animated: behavior === "smooth",
          })
        },
      }),
      []
    )

    return (
      <LegendList
        ref={listRef}
        data={tweetIds}
        renderItem={renderTweet}
        keyExtractor={keyExtractor}
        estimatedItemSize={ESTIMATED_ITEM_SIZE}
        drawDistance={1500}
        initialScrollOffset={initialOffset ?? 0}
        maintainVisibleContentPosition
        // Each row owns the state of its tweet embed (fetch, load, size), so
        // a recycled row would briefly show the previous tweet.
        recycleItems={false}
        onScroll={handleScroll}
        // The loader returns the whole result set, so the end of the list
        // is the end of the results — say so instead of showing a skeleton
        // that never resolves.
        ListFooterComponent={
          <p className="mx-auto max-w-xl px-4 py-8 text-center text-xs text-muted-foreground">
            {tweetIds.length === 1
              ? "That's the only result"
              : `End of results · ${tweetIds.length.toLocaleString("en-US")} tweets`}
          </p>
        }
        useWindowScroll
        className="w-full"
        contentContainerClassName="py-2"
      />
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
function TweetSkeleton() {
  return (
    <div
      aria-hidden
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
