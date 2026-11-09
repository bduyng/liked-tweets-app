import * as React from "react"

import { HugeiconsIcon } from "@hugeicons/react"
import { Clock01Icon, Delete02Icon, PinIcon } from "@hugeicons/core-free-icons"
import type { SearchHistoryEntry } from "@/lib/search-history"
import { NavBookmarks } from "@/components/nav-bookmarks"
import { NavUser } from "@/components/nav-user"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  SidebarSeparator,
  useSidebar,
} from "@/components/ui/sidebar"

export const currentUser = {
  name: "bduyng",
  email: "liked-tweets@example.com",
  avatar:
    "https://pbs.twimg.com/profile_images/1605448030471065600/qoWHyqkh_400x400.jpg",
}

/**
 * Personal panel: things that belong to the reader rather than the
 * collection — bookmarked searches and recent history.
 */
export function SidebarRight({
  bookmarks,
  recent,
  onSelectQuery,
  onTogglePin,
  onDeleteSearch,
  onClearRecent,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  bookmarks: Array<SearchHistoryEntry>
  recent: Array<SearchHistoryEntry>
  onSelectQuery: (query: string) => void
  onTogglePin: (query: string) => void
  onDeleteSearch: (query: string) => void
  onClearRecent: () => void
}) {
  return (
    <Sidebar side="right" {...props}>
      <SidebarHeader className="h-16 justify-center border-b border-sidebar-border">
        <NavUser user={currentUser} />
      </SidebarHeader>
      <SidebarContent>
        <NavBookmarks
          bookmarks={bookmarks}
          onSelect={onSelectQuery}
          onUnpin={onTogglePin}
          onDelete={onDeleteSearch}
        />
        <SidebarSeparator className="mx-0" />
        <RecentSearches
          recent={recent}
          onSelect={onSelectQuery}
          onPin={onTogglePin}
          onDelete={onDeleteSearch}
          onClear={onClearRecent}
        />
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}

function RecentSearches({
  recent,
  onSelect,
  onPin,
  onDelete,
  onClear,
}: {
  recent: Array<SearchHistoryEntry>
  onSelect: (query: string) => void
  onPin: (query: string) => void
  onDelete: (query: string) => void
  onClear: () => void
}) {
  const { isMobile, setOpenMobile } = useSidebar()

  return (
    <SidebarGroup>
      <SidebarGroupLabel>Recent searches</SidebarGroupLabel>
      {recent.length > 0 && (
        <SidebarGroupAction
          title="Clear recent searches"
          className="top-3.5 aspect-auto h-5 w-auto px-1.5 text-xs text-sidebar-foreground/70"
          onClick={onClear}
        >
          Clear
        </SidebarGroupAction>
      )}
      <SidebarMenu>
        {recent.map((item) => (
          <SidebarMenuItem key={item.query} className="group/recent">
            <SidebarMenuButton
              tooltip={item.query}
              onClick={() => {
                onSelect(item.query)
                if (isMobile) setOpenMobile(false)
              }}
              className="group-hover/recent:pr-14"
            >
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={2} />
              <span className="truncate">{item.query}</span>
            </SidebarMenuButton>
            <SidebarMenuAction
              showOnHover
              title="Pin as bookmark"
              className="right-7"
              onClick={() => onPin(item.query)}
            >
              <HugeiconsIcon icon={PinIcon} strokeWidth={2} />
              <span className="sr-only">Pin {item.query}</span>
            </SidebarMenuAction>
            <SidebarMenuAction
              showOnHover
              title="Remove from history"
              onClick={() => onDelete(item.query)}
            >
              <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
              <span className="sr-only">Remove {item.query}</span>
            </SidebarMenuAction>
          </SidebarMenuItem>
        ))}
        {recent.length === 0 && (
          <SidebarMenuItem>
            <p className="px-2 py-1.5 text-xs leading-relaxed text-sidebar-foreground/60">
              Your searches will show up here.
            </p>
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarGroup>
  )
}
