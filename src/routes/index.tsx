import { SidebarLeft } from "@/components/sidebar-left"
import { SidebarRight } from "@/components/sidebar-right"
import { TweetList } from "@/components/tweet-list"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar"
import { fetchSavedTweetIds, refreshTweets } from "@/lib/tweets.functions"
import { ArrowUp01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
import { createFileRoute, useRouter } from "@tanstack/react-router"
import * as React from "react"

// data
import { getServerlessDriverData } from "../data/db"

export const Route = createFileRoute("/")({
  loader: async () => {
    const savedTweetIds = await fetchSavedTweetIds()
    const dbVersion = await getServerlessDriverData()
    return { savedTweetIds, dbVersion }
  },
  component: RouteComponent,
})

function RouteComponent() {
  const router = useRouter()
  const { savedTweetIds, dbVersion } = Route.useLoaderData()
  const [newTweetIds, setNewTweetIds] = React.useState<string[]>([])
  const [, setIsRefreshing] = React.useState(false)
  const [isLoading] = React.useState(false)
  const [hasMore] = React.useState(true)

  // Trigger refresh on mount
  React.useEffect(() => {
    const checkForNewTweets = async () => {
      setIsRefreshing(true)
      try {
        const result = await refreshTweets()
        if (result && result.length > 0) {
          setNewTweetIds(result)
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

    checkForNewTweets()
  }, [])

  const handleRefreshClick = () => {
    setNewTweetIds([])
    router.invalidate()
  }

  const loadMore = React.useCallback(async () => {
    // Implement pagination if needed
  }, [])

  return (
    <SidebarProvider>
      <SidebarLeft />
      <SidebarInset className="flex h-screen flex-col">
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-4">
          <div className="flex flex-1 items-center gap-2">
            <SidebarTrigger />
            <Separator orientation="vertical" className="mr-2 h-4" />
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem>
                  <BreadcrumbPage className="line-clamp-1 font-semibold">
                    Liked Tweets (DB Version: {dbVersion})
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
        </header>
        <div className="relative min-h-0 flex-1 overflow-hidden">
          <TweetList
            tweetIds={savedTweetIds}
            onLoadMore={loadMore}
            hasMore={hasMore}
            isLoadingMore={isLoading}
          />
          {newTweetIds.length > 0 && (
            <div className="absolute top-4 left-1/2 z-[9999] -translate-x-1/2">
              <Button
                onClick={handleRefreshClick}
                className="h-8 rounded-full bg-blue-500 px-4 py-0 text-xs font-bold text-white shadow-lg hover:bg-blue-600"
              >
                <HugeiconsIcon
                  icon={ArrowUp01Icon}
                  className="mr-1 h-3 w-3"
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
