import {
  ArrowUp01Icon,
  SearchRemoveIcon,
  SidebarLeftIcon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import { parseAsString, useQueryState } from "nuqs"
import * as React from "react"
import { getServerlessDriverData } from "../data/db"
import type { TweetListHandle } from "@/components/tweet-list"
import type { FeedFilters } from "@/components/sidebar-left"
import { SearchInput } from "@/components/search-input"
import { SidebarLeft } from "@/components/sidebar-left"
import { SidebarRight, currentUser } from "@/components/sidebar-right"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { TweetList } from "@/components/tweet-list"
import { Button } from "@/components/ui/button"
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty"
import {
  SidebarInset,
  SidebarProvider,
  useSidebar,
} from "@/components/ui/sidebar"
import { useSearchHistory } from "@/hooks/use-search-history"
import {
  fetchLatestLikedAt,
  fetchSavedTweetIds,
  refreshTweets,
} from "@/lib/tweets.functions"
import {
  effectiveSort,
  parseSinceWindow,
  parseSortOrder,
  sortOptionsFor,
} from "@/lib/feed-filters"
import { parseSearchQuery } from "@/lib/parse-search"
import { cn } from "@/lib/utils"

// data

export const Route = createFileRoute("/")({
  validateSearch: (search: Record<string, unknown>) => {
    return {
      q: (search.q as string) || "",
      // Optional filters. Exposed as query params so a filtered view is
      // linkable; the input UI still only drives `q` for now.
      author: (search.author as string) || undefined,
      tag: (search.tag as string) || undefined,
      sort: parseSortOrder(search.sort),
      // The router JSON-parses params, so `?media=1` arrives as a number.
      media: [true, 1, "1", "true"].includes(search.media as never)
        ? true
        : undefined,
      since: parseSinceWindow(search.since),
    }
  },
  loaderDeps: ({ search }) => ({
    q: search.q,
    author: search.author,
    tag: search.tag,
    sort: search.sort,
    media: search.media,
    since: search.since,
  }),
  loader: async ({ deps }) => {
    // Independent reads, so they run together rather than one after another.
    const [savedTweetIds, dbVersion, latestLikedAt] = await Promise.all([
      fetchSavedTweetIds({
        data: {
          query: deps.q,
          author: deps.author,
          tag: deps.tag,
          sort: deps.sort,
          media: deps.media,
          since: deps.since,
        },
      }),
      getServerlessDriverData(),
      fetchLatestLikedAt(),
    ])
    return { savedTweetIds, dbVersion, latestLikedAt }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const router = useRouter()
  const { savedTweetIds, latestLikedAt } = Route.useLoaderData()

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
  const saveSearchEvent = React.useEffectEvent(saveSearch)
  React.useEffect(() => {
    const query = q.trim()
    if (query.length < 2) return

    const timeout = setTimeout(() => {
      void saveSearchEvent(query)
    }, 1500)

    return () => clearTimeout(timeout)
  }, [q])

  const [newTweetIds, setNewTweetIds] = React.useState<Array<string>>([])
  const [isRefreshing, setIsRefreshing] = React.useState(false)
  const isRefreshingRef = React.useRef(false)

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

  // Newest like this tab already shows. A refresh asks for likes after it,
  // so likes pulled in by another tab's sync still reach this one. Moves
  // forward when the loader reloads (the chip click) and never backward.
  const seenUpToRef = React.useRef<string | null>(latestLikedAt)
  React.useEffect(() => {
    if (
      latestLikedAt &&
      (!seenUpToRef.current || latestLikedAt > seenUpToRef.current)
    ) {
      seenUpToRef.current = latestLikedAt
    }
  }, [latestLikedAt])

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
        const { ids } = await refreshTweets({
          data: { since: seenUpToRef.current },
        })
        // `ids` is everything after the mark, so it replaces rather than
        // adds to the list: the count stays exact across repeated polls.
        setNewTweetIds(ids)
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

  // Set while a refresh is in flight. The jump to the top has to wait for
  // the new ids: the list anchors on the current first row when rows are
  // prepended, so scrolling first would leave the reader below the new ones.
  const scrollToTopOnLoadRef = React.useRef(false)

  const handleRefreshClick = async () => {
    setNewTweetIds([])
    scrollToTopOnLoadRef.current = true
    tweetListRef.current?.scrollToTop()
    await router.invalidate()
  }

  React.useEffect(() => {
    if (!scrollToTopOnLoadRef.current) return
    scrollToTopOnLoadRef.current = false
    // One frame for the list to lay out the prepended rows.
    const frame = requestAnimationFrame(() => {
      scrollOffsetRef.current = 0
      tweetListRef.current?.scrollToTop()
    })
    return () => cancelAnimationFrame(frame)
  }, [savedTweetIds])

  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const filters: FeedFilters = {
    sort: search.sort,
    media: search.media === true,
    since: search.since,
  }

  const handleFiltersChange = React.useCallback(
    (next: Partial<FeedFilters>) => {
      void navigate({
        search: (prev) => {
          const merged = { ...prev, ...next }
          return {
            ...prev,
            sort: merged.sort,
            media: merged.media ? true : undefined,
            since: merged.since,
          }
        },
      })
    },
    [navigate]
  )

  // Free text of the search, without #tag / @author tokens; relevance
  // ranking needs it.
  const searchText = React.useMemo(() => parseSearchQuery(q).query, [q])

  const hasActiveSearch =
    q.trim() !== "" ||
    filters.sort !== "liked" ||
    filters.media ||
    filters.since !== undefined

  const clearSearch = () => {
    void navigate({
      search: {
        q: "",
        author: undefined,
        tag: undefined,
        sort: "liked",
        media: undefined,
        since: undefined,
      },
    })
  }

  return (
    <SidebarProvider>
      <SidebarLeft
        query={q}
        onQueryChange={(next) => void setQ(next)}
        filters={filters}
        onFiltersChange={handleFiltersChange}
      />
      <RightPanelLayout
        sidebar={
          <SidebarRight
            bookmarks={pinned}
            recent={recent}
            onSelectQuery={handleSelectQuery}
            onTogglePin={togglePin}
            onDeleteSearch={removeSearch}
            onClearRecent={clearRecent}
          />
        }
        searchInput={
          <SearchInput
            value={q}
            onChange={setQ}
            resultCount={savedTweetIds.length}
            sort={effectiveSort(filters.sort, searchText)}
            sortOptions={sortOptionsFor(searchText)}
            onSortChange={(sort) => handleFiltersChange({ sort })}
            pinned={pinned}
            recent={recent}
            onSaveSearch={saveSearch}
            onTogglePin={togglePin}
            onDeleteSearch={removeSearch}
            onClearHistory={clearRecent}
          />
        }
      >
        {/* New likes only belong at the top of the unfiltered feed. */}
        {newTweetIds.length > 0 && !hasActiveSearch && (
          // Zero-height sticky row: floats over the feed below the header
          // without pushing the first tweet down.
          <div className="sticky top-20 z-20 flex h-0 justify-center">
            <Button
              onClick={() => void handleRefreshClick()}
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
        {savedTweetIds.length === 0 ? (
          <NoResults
            query={q.trim()}
            hasActiveSearch={hasActiveSearch}
            onClear={clearSearch}
          />
        ) : (
          <TweetList
            ref={tweetListRef}
            tweetIds={savedTweetIds}
            initialOffset={scrollOffsetRef.current}
            onScrollOffsetChange={handleScrollOffsetChange}
          />
        )}
      </RightPanelLayout>
    </SidebarProvider>
  )
}

/**
 * The feed plus the right panel, under their own sidebar provider so each
 * panel collapses independently. Rendered inside the left provider, which is
 * why the left trigger is read here, before the inner provider shadows it.
 */
function RightPanelLayout({
  sidebar,
  searchInput,
  children,
}: {
  sidebar: React.ReactNode
  searchInput: React.ReactNode
  children: React.ReactNode
}) {
  const left = useSidebar()

  return (
    <SidebarProvider
      cookieName="sidebar_right_state"
      keyboardShortcut="."
      className="min-w-0 flex-1"
    >
      {/*
        The page itself scrolls (not an inner box) so iOS's tap-the-status-bar
        gesture, which only scrolls the document, jumps the feed to the top.
      */}
      <SidebarInset className="min-w-0">
        {/*
          Three columns: the middle one is the feed's own width (max-w-xl with
          the same px-4 gutter), and the equal 1fr sides keep it centred over
          the feed regardless of what sits in each corner.
        */}
        <header className="sticky top-0 z-30 grid h-16 shrink-0 grid-cols-[minmax(auto,1fr)_minmax(0,36rem)_minmax(auto,1fr)] items-center border-b bg-background px-2">
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon-lg"
              onClick={left.toggleSidebar}
              aria-expanded={left.isMobile ? left.openMobile : left.open}
              title="Toggle overview (⌘B)"
            >
              <HugeiconsIcon
                icon={SidebarLeftIcon}
                strokeWidth={2}
                className="size-5"
              />
              <span className="sr-only">Toggle overview panel</span>
            </Button>
          </div>
          <div className="min-w-0 px-2 sm:px-4">{searchInput}</div>
          <div className="flex items-center justify-end">
            <RightPanelToggle />
          </div>
        </header>
        <div className="relative">{children}</div>
      </SidebarInset>
      {sidebar}
    </SidebarProvider>
  )
}

/** The reader's avatar doubles as the toggle for their personal panel. */
function RightPanelToggle() {
  const { toggleSidebar, open, openMobile, isMobile } = useSidebar()
  const expanded = isMobile ? openMobile : open

  return (
    <Button
      variant="ghost"
      size="icon-lg"
      onClick={toggleSidebar}
      aria-expanded={expanded}
      title="Toggle personal panel (⌘.)"
      className="rounded-full"
    >
      <Avatar
        className={cn(
          "size-8 ring-2 ring-offset-2 ring-offset-background transition-shadow",
          expanded ? "ring-primary/70" : "ring-transparent"
        )}
      >
        <AvatarImage src={currentUser.avatar} alt="" />
        <AvatarFallback>
          {currentUser.name.slice(0, 2).toUpperCase()}
        </AvatarFallback>
      </Avatar>
      <span className="sr-only">Toggle personal panel</span>
    </Button>
  )
}

function NoResults({
  query,
  hasActiveSearch,
  onClear,
}: {
  query: string
  hasActiveSearch: boolean
  onClear: () => void
}) {
  return (
    <Empty className="min-h-[calc(100svh-4rem)]">
      <EmptyHeader>
        <EmptyMedia variant="icon">
          <HugeiconsIcon icon={SearchRemoveIcon} strokeWidth={2} />
        </EmptyMedia>
        <EmptyTitle>No results</EmptyTitle>
        <EmptyDescription>
          {query
            ? `Nothing matches “${query}” with the current filters.`
            : hasActiveSearch
              ? "No tweets match the current filters."
              : "No tweets saved yet."}
        </EmptyDescription>
      </EmptyHeader>
      {hasActiveSearch && (
        <EmptyContent>
          <Button variant="outline" size="sm" onClick={onClear}>
            Clear search and filters
          </Button>
        </EmptyContent>
      )}
    </Empty>
  )
}
