import { SidebarLeft } from "@/components/sidebar-left";
import { SidebarRight } from "@/components/sidebar-right";
import { TweetList } from "@/components/tweet-list";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { createFileRoute } from "@tanstack/react-router";
import * as React from "react";

import INITIAL_TWEETS from "@/db/tweet-ids.json";

export const Route = createFileRoute("/")({ component: RouteComponent });

function RouteComponent() {
  const [tweetIds, setTweetIds] = React.useState(INITIAL_TWEETS);
  const [isLoading, setIsLoading] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(true);

  const loadMore = React.useCallback(async () => {
    if (isLoading || !hasMore) return;
    setIsLoading(true);

    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 1000));

    // Append same IDs to simulate more data
    setTweetIds((prev) => [...prev, ...INITIAL_TWEETS]);

    // Stop after 3 pages for this demo
    if (tweetIds.length > 15) {
      setHasMore(false);
    }
    setIsLoading(false);
  }, [isLoading, hasMore, tweetIds.length]);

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
                    Liked Tweets
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </BreadcrumbList>
            </Breadcrumb>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-hidden">
          <TweetList
            tweetIds={tweetIds}
            onLoadMore={loadMore}
            hasMore={hasMore}
            isLoadingMore={isLoading}
          />
        </div>
      </SidebarInset>
      <SidebarRight />
    </SidebarProvider>
  );
}
