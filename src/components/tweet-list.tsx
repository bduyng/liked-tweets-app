"use client";

import { useVirtualizer } from "@tanstack/react-virtual";
import * as React from "react";
import { SafeTweet } from "@/components/safe-tweet";

interface TweetListProps {
  tweetIds: string[];
  onLoadMore?: () => void;
  hasMore?: boolean;
  isLoadingMore?: boolean;
}

export interface TweetListHandle {
  scrollToTop: () => void;
}

export const TweetList = React.forwardRef<TweetListHandle, TweetListProps>(function TweetList(
  { tweetIds, onLoadMore, hasMore, isLoadingMore },
  ref,
) {
  const parentRef = React.useRef<HTMLDivElement>(null);

  const virtualizer = useVirtualizer({
    count: hasMore ? tweetIds.length + 1 : tweetIds.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 300,
    overscan: 5,
  });

  React.useImperativeHandle(
    ref,
    () => ({
      scrollToTop: () => {
        virtualizer.scrollToOffset(0, { behavior: "instant" });
      },
    }),
    [virtualizer],
  );

  const virtualItems = virtualizer.getVirtualItems();

  React.useEffect(() => {
    const lastItem = virtualItems[virtualItems.length - 1];
    if (!lastItem) return;

    if (lastItem.index >= tweetIds.length - 1 && hasMore && !isLoadingMore && onLoadMore) {
      onLoadMore();
    }
  }, [hasMore, isLoadingMore, onLoadMore, tweetIds.length, virtualItems]);

  return (
    <div
      ref={parentRef}
      className="h-full w-full overflow-y-auto py-2"
      style={{
        contain: "strict",
      }}
    >
      <div
        style={{
          height: `${virtualizer.getTotalSize()}px`,
          width: "100%",
          position: "relative",
        }}
      >
        {virtualItems.map((virtualItem) => {
          const isLoaderRow = virtualItem.index >= tweetIds.length;
          const tweetId = tweetIds[virtualItem.index];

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
                  <div className="flex items-center justify-center p-8 text-sm text-muted-foreground italic">
                    Loading more tweets...
                  </div>
                ) : (
                  <div className="min-h-[100px] w-full [&_.react-tweet-theme]:!my-2">
                    <SafeTweet id={tweetId} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});
