"use client"

import * as React from "react"

import type { SafeTweetProps } from "@/components/safe-tweet.types"

function TweetSkeletonFallback() {
  return <div className="min-h-[120px] animate-pulse rounded-xl border bg-muted/40" />
}

export function SafeTweet(props: SafeTweetProps) {
  const [Impl, setImpl] = React.useState<React.ComponentType<SafeTweetProps> | null>(null)

  React.useEffect(() => {
    void import("@/components/safe-tweet-impl").then((mod) => {
      setImpl(() => mod.SafeTweetImpl)
    })
  }, [])

  if (!Impl) {
    return props.fallback ?? <TweetSkeletonFallback />
  }

  return <Impl {...props} fallback={props.fallback ?? <TweetSkeletonFallback />} />
}
