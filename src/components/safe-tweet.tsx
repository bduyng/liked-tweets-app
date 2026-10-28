"use client"

import * as React from "react"

import type { SafeTweetProps } from "@/components/safe-tweet.types"
import type { TwitterComponents } from "react-tweet"

type ImplComponent = React.ComponentType<
  SafeTweetProps & { components?: TwitterComponents }
>

// Resolve the heavy implementation once for the whole app, not once per row.
// Previously each mounted row ran its own dynamic import, so a row scrolling
// back into view remounted, re-imported, and re-fetched — which is what made
// the feed lurch as the reader scrolled upward.
const implPromise: Promise<ImplComponent> =
  import("@/components/safe-tweet-impl").then(
    (mod) => mod.SafeTweetImpl as ImplComponent
  )

/**
 * Placeholder shaped like a real tweet.
 *
 * Height is the important part, not the looks: a virtualized row is measured
 * from this placeholder and re-measured once the tweet resolves. A 120px box
 * that becomes a 600px tweet forces the virtualizer to correct the layout of
 * every row below it. Matching a typical tweet's height keeps that correction
 * small and, more importantly, keeps it local.
 */
function TweetSkeletonFallback() {
  return (
    <div className="flex gap-3 py-3" data-testid="tweet-skeleton">
      <div className="size-10 shrink-0 animate-pulse rounded-full bg-muted" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-center gap-2">
          <div className="h-3 w-28 animate-pulse rounded-full bg-muted" />
          <div className="h-3 w-16 animate-pulse rounded-full bg-muted/60" />
        </div>
        <div className="h-3 w-full animate-pulse rounded-full bg-muted/80" />
        <div className="h-3 w-11/12 animate-pulse rounded-full bg-muted/80" />
        <div className="mt-1 h-3 w-3/4 animate-pulse rounded-full bg-muted/80" />
      </div>
    </div>
  )
}

export function SafeTweet(props: SafeTweetProps) {
  const [Impl, setImpl] = React.useState<ImplComponent | null>(null)

  React.useEffect(() => {
    let active = true
    void implPromise
      .then((mod) => {
        if (active) setImpl(() => mod)
      })
      .catch((error: unknown) => {
        // A failed chunk load would otherwise leave every row stuck on its
        // skeleton forever, with no signal in the console.
        console.error("Failed to load tweet renderer", error)
      })
    return () => {
      active = false
    }
  }, [])

  const fallback = props.fallback ?? <TweetSkeletonFallback />

  if (!Impl) {
    return fallback
  }

  return <Impl {...props} fallback={fallback} />
}
