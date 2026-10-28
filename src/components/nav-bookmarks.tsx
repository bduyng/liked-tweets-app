import { HugeiconsIcon } from "@hugeicons/react"
import {
  Bookmark02Icon,
  Delete02Icon,
  MoreHorizontalCircle01Icon,
  PinOffIcon,
} from "@hugeicons/core-free-icons"
import type { SearchHistoryEntry } from "@/lib/search-history"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"

interface NavBookmarksProps {
  bookmarks: Array<SearchHistoryEntry>
  onSelect: (query: string) => void
  onUnpin: (query: string) => void
  onDelete: (query: string) => void
}

export function NavBookmarks({
  bookmarks,
  onSelect,
  onUnpin,
  onDelete,
}: NavBookmarksProps) {
  const { isMobile, setOpenMobile } = useSidebar()

  const select = (query: string) => {
    onSelect(query)
    if (isMobile) setOpenMobile(false)
  }

  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>Bookmarks</SidebarGroupLabel>
      <SidebarMenu>
        {bookmarks.map((item) => (
          <SidebarMenuItem key={item.query}>
            <SidebarMenuButton
              tooltip={item.query}
              onClick={() => select(item.query)}
            >
              <HugeiconsIcon icon={Bookmark02Icon} strokeWidth={2} />
              <span className="truncate">{item.query}</span>
            </SidebarMenuButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SidebarMenuAction
                  showOnHover
                  className="aria-expanded:bg-muted"
                >
                  <HugeiconsIcon
                    icon={MoreHorizontalCircle01Icon}
                    strokeWidth={2}
                  />
                  <span className="sr-only">More</span>
                </SidebarMenuAction>
              </DropdownMenuTrigger>
              <DropdownMenuContent
                className="w-48 rounded-lg"
                side={isMobile ? "bottom" : "right"}
                align={isMobile ? "end" : "start"}
              >
                <DropdownMenuItem onSelect={() => onUnpin(item.query)}>
                  <HugeiconsIcon
                    icon={PinOffIcon}
                    strokeWidth={2}
                    className="text-muted-foreground"
                  />
                  <span>Unpin</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onSelect={() => onDelete(item.query)}
                >
                  <HugeiconsIcon icon={Delete02Icon} strokeWidth={2} />
                  <span>Delete</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        ))}
        {bookmarks.length === 0 && (
          <SidebarMenuItem>
            <p className="px-2 py-1.5 text-xs leading-relaxed text-sidebar-foreground/60">
              Pin a search to keep it here.
            </p>
          </SidebarMenuItem>
        )}
      </SidebarMenu>
    </SidebarGroup>
  )
}
