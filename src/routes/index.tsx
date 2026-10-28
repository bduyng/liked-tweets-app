import { ArrowUp01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { parseAsString, useQueryState } from "nuqs"
import * as React from "react"
import { getServerlessDriverData } from "../data/db"
import type { TweetListHandle } from "@/components/tweet-list"
import { SearchInput } from "@/components/search-input"
import { SidebarLeft } from "@/components/sidebar-left"
import { SidebarRight } from "@/components/sidebar-right"
import { TweetList } from "@/components/tweet-list"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { useSearchHistory } from "@/hooks/use-search-history"
import { fetchSavedTweetIds, refreshTweets } from "@/lib/tweets.functions"

// data

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>) => {
    return {
      q: (search.q as string) || "",
      // Optional filters. Exposed as query params so a filtered view is
      // linkable; the input UI still only drives `q` for now.
      author: (search.author as string) || undefined,
      tag: (search.tag as string) || undefined,
      sort: search.sort === "recent" ? ("recent" as const) : ("liked" as const),
    }
  },
  loaderDeps: ({ search }) => ({
    q: search.q,
    author: search.author,
    tag: search.tag,
    sort: search.sort,
  }),
  loader: async ({ deps }) => {
    const savedTweetIds = await (fetchSavedTweetIds as any)({
      data: {
        query: deps.q,
        author: deps.author,
        tag: deps.tag,
        sort: deps.sort,
      },
    })
    const dbVersion = await getServerlessDriverData()
    return { savedTweetIds, dbVersion }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const router = useRouter()
  const { savedTweetIds } = Route.useLoaderData()

  const [q, setQ] = useQueryState(
    "q",
    parseAsString.withDefault("").withOptions({
      shallow: false, // Trigger a reload to run the loader
      clearOnDefault: true,
    })
  )

  const { pinned, recent, saveSearch, togglePin, removeSearch, clearRecent } =
    useSearchHistory()

  // Picking a saved search both navigates and bumps its recency, so the
  // history stays ordered by what was actually used, not just typed.
  const handleSelectQuery = React.useCallback(
    (next: string) => {
      void setQ(next)
      void saveSearch(next)
    },
    [setQ, saveSearch]
  )

  // Typing is the search action here (results update live), so persist the
  // settled term instead of requiring Enter. The timeout also keeps prefix
  // steps out of the history while the reader is still typing.
  React.useEffect(() => {
    const query = q.trim()
    if (query.length < 2) return

    const timeout = setTimeout(() => {
      void saveSearch(query)
    }, 1500)

    return () => clearTimeout(timeout)
  }, [q, saveSearch])

  const [newTweetIds, setNewTweetIds] = React.useState<Array<string>>([])
  const [isRefreshing, setIsRefreshing] = React.useState(false)
  const isRefreshingRef = React.useRef(false)
  const [isLoading] = React.useState(false)
  const [hasMore] = React.useState(true)

  const tweetListRef = React.useRef<TweetListHandle>(null)
  // Survives unmount so returning to the feed restores the reader's place
  // instead of snapping them back to the top.
  const scrollOffsetRef = React.useRef(0)
  const didMountRef = React.useRef(false)

  const handleScrollOffsetChange = React.useCallback((offset: number) => {
    scrollOffsetRef.current = offset
  }, [])

  // A new query is a new result set — start it at the top and reset the
  // snapshot so the old offset is not restored onto unrelated content.
  // Skipped on the first run: that is the restore path, not a new query.
  React.useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true
      return
    }
    scrollOffsetRef.current = 0
    tweetListRef.current?.scrollToTop()
  }, [q])

  // Update ref whenever state changes
  React.useEffect(() => {
    isRefreshingRef.current = isRefreshing
  }, [isRefreshing])

  // Trigger refresh on mount and repeat every 1m
  React.useEffect(() => {
    const checkForNewTweets = async () => {
      // Use ref to check if already refreshing to avoid interval overlap
      if (isRefreshingRef.current) return

      setIsRefreshing(true)
      try {
        const result = await refreshTweets()
        if (result && result.length > 0) {
          setNewTweetIds((prev) => [...new Set([...result, ...prev])])
        }
      } catch (error) {
        console.error(
          "Failed to refresh tweets:",
          error instanceof Error ? error.message : error
        )
      } finally {
        setIsRefreshing(false)
      }
    }

    void checkForNewTweets()
    const interval = setInterval(checkForNewTweets, 60 * 1000)
    return () => clearInterval(interval)
  }, [])

  const handleRefreshClick = () => {
    setNewTweetIds([])
    tweetListRef.current?.scrollToTop()
    void router.invalidate()
  }

  const loadMore = React.useCallback(async () => {
    // Implement pagination if needed
  }, [])

  return (
    <SidebarProvider>
      <SidebarLeft
        bookmarks={pinned}
        onSelectQuery={handleSelectQuery}
        onTogglePin={togglePin}
        onDeleteSearch={removeSearch}
      />
      <SidebarInset className="flex h-screen flex-col">
        <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center gap-2 border-b bg-background px-4">
          <div className="flex flex-1 items-center gap-2">
            <div className="flex items-center gap-2 @min-[1024px]:absolute">
              <SidebarTrigger />
              <Separator orientation="vertical" className="my-auto h-4" />
            </div>

            {/* Mobile Search Input - Standard flex flow */}
            <div className="max-w-xl flex-1 md:mx-auto">
              <SearchInput
                value={q}
                onChange={setQ}
                resultCount={savedTweetIds.length}
                pinned={pinned}
                recent={recent}
                onSaveSearch={saveSearch}
                onTogglePin={togglePin}
                onDeleteSearch={removeSearch}
                onClearHistory={clearRecent}
              />
            </div>
          </div>

          {/* Desktop Search Input - Absolutely centered */}
          {/* <div className="pointer-events-none absolute top-1/2 left-1/2 hidden w-full -translate-x-1/2 -translate-y-1/2 items-center justify-center px-4 sm:flex">
            <SearchInput
              value={q}
              onChange={setQ}
              resultCount={savedTweetIds.length}
              className="pointer-events-auto w-full max-w-xl"
            />
          </div> */}
        </header>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <TweetList
            ref={tweetListRef}
            tweetIds={savedTweetIds}
            onLoadMore={loadMore}
            hasMore={hasMore}
            isLoadingMore={isLoading}
            initialOffset={scrollOffsetRef.current}
            onScrollOffsetChange={handleScrollOffsetChange}
          />
          {newTweetIds.length > 0 && (
            <div className="absolute top-4 left-1/2 z-20 -translate-x-1/2">
              <Button
                onClick={handleRefreshClick}
                className="h-8 rounded-full bg-blue-500 px-4 py-0 text-xs font-bold text-white shadow-lg hover:bg-blue-600"
              >
                <HugeiconsIcon
                  icon={ArrowUp01Icon}
                  className="mr-1 size-3"
                  strokeWidth={2.5}
                />
                {newTweetIds.length} new{" "}
                {newTweetIds.length === 1 ? "tweet" : "tweets"}
              </Button>
            </div>
          )}
        </div>
      </SidebarInset>
      <SidebarRight />
    </SidebarProvider>
  )
}
