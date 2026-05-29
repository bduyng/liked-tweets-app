"use client"

import * as React from "react"
import {
  EmbeddedTweet,
  TweetNotFound,
  TweetSkeleton,
  useTweet,
} from "react-tweet"
import type { TwitterComponents } from "react-tweet"

import type { SafeTweetProps } from "@/components/safe-tweet.types"
import { normalizeTweetForEmbed } from "@/lib/normalize-tweet"

type SafeTweetImplProps = SafeTweetProps & {
  components?: TwitterComponents
}

class TweetRenderErrorBoundary extends React.Component<
  { children: React.ReactNode; tweetId: string },
  { hasError: boolean }
> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidUpdate(prevProps: { tweetId: string }) {
    if (prevProps.tweetId !== this.props.tweetId) {
      this.setState({ hasError: false })
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          This tweet could not be displayed.
        </div>
      )
    }

    return this.props.children
  }
}

export function SafeTweetImpl({
  id,
  apiUrl,
  fallback = <TweetSkeleton />,
  components,
  fetchOptions,
  onError,
}: SafeTweetImplProps) {
  const { data, error, isLoading } = useTweet(id, apiUrl, fetchOptions)

  const tweet = React.useMemo(
    () => (data ? normalizeTweetForEmbed(data) : undefined),
    [data],
  )

  if (isLoading) return fallback

  if (error || !tweet) {
    const NotFound = components?.TweetNotFound ?? TweetNotFound
    return <NotFound error={onError ? onError(error) : error} />
  }

  return (
    <TweetRenderErrorBoundary tweetId={id}>
      <EmbeddedTweet tweet={tweet} components={components} />
    </TweetRenderErrorBoundary>
  )
}
