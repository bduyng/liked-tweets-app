import * as React from "react"

import { format } from "date-fns"
import { HugeiconsIcon } from "@hugeicons/react"
import { DatabaseIcon } from "@hugeicons/core-free-icons"
import type { DatabaseStats } from "@/lib/tweets.server"
import { SORT_LABELS, effectiveSort, sortOptionsFor } from "@/lib/feed-filters"
import type { SinceWindow, SortOrder } from "@/lib/feed-filters"
import { parseSearchQuery, toggleSearchToken } from "@/lib/parse-search"
import { fetchDatabaseStats } from "@/lib/tweets.functions"
import { cn } from "@/lib/utils"
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupAction,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar"

export type FeedFilters = {
  sort: SortOrder
  media: boolean
  since?: SinceWindow
}

const SINCE_OPTIONS = [
  { value: undefined, label: "Any time" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "365d", label: "1 year" },
] as const

const numberFormat = new Intl.NumberFormat("en-US")

function useDatabaseStats() {
  const [stats, setStats] = React.useState<DatabaseStats | null>(null)

  React.useEffect(() => {
    let cancelled = false
    fetchDatabaseStats()
      .then((next) => {
        if (!cancelled) setStats(next)
      })
      .catch((error) => {
        console.error("Failed to load database stats:", error)
      })
    return () => {
      cancelled = true
    }
  }, [])

  return stats
}

/**
 * Collection-wide panel: what is in the database and how to slice it. Nothing
 * here is personal — saved searches and bookmarks live in the right panel.
 */
export function SidebarLeft({
  query,
  onQueryChange,
  filters,
  onFiltersChange,
  ...props
}: React.ComponentProps<typeof Sidebar> & {
  query: string
  onQueryChange: (query: string) => void
  filters: FeedFilters
  onFiltersChange: (next: Partial<FeedFilters>) => void
}) {
  const stats = useDatabaseStats()
  const { isMobile, setOpenMobile } = useSidebar()
  const parsed = React.useMemo(() => parseSearchQuery(query), [query])
  const activeTags = React.useMemo(() => new Set(parsed.tags), [parsed])
  const activeAuthors = React.useMemo(() => new Set(parsed.authors), [parsed])

  const toggleToken = (kind: "tag" | "author", value: string) => {
    onQueryChange(toggleSearchToken(query, kind, value))
    if (isMobile) setOpenMobile(false)
  }

  const filtersActive =
    filters.sort !== "liked" || filters.media || filters.since !== undefined

  return (
    <Sidebar className="border-r-0" {...props}>
      <SidebarHeader className="gap-3">
        <div className="flex items-center gap-2 px-2 pt-1">
          <div className="flex size-7 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
            <HugeiconsIcon
              icon={DatabaseIcon}
              strokeWidth={2}
              className="size-4"
            />
          </div>
          <div className="min-w-0 leading-tight">
            <p className="truncate text-sm font-semibold">Liked tweets</p>
            <p className="truncate text-xs text-sidebar-foreground/60">
              {stats?.firstPostedAt && stats.lastPostedAt
                ? `${format(new Date(stats.firstPostedAt), "MMM yyyy")} – ${format(new Date(stats.lastPostedAt), "MMM yyyy")}`
                : "Collection overview"}
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-1.5 px-1">
          <StatTile label="Posts" value={stats?.total} />
          <StatTile label="Authors" value={stats?.authors} />
          <StatTile label="Tags" value={stats?.tags} />
          <StatTile label="With media" value={stats?.withMedia} />
        </dl>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Filters</SidebarGroupLabel>
          {filtersActive && (
            <SidebarGroupAction
              title="Reset filters"
              className="top-3.5 aspect-auto h-5 w-auto px-1.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() =>
                onFiltersChange({
                  sort: "liked",
                  media: false,
                  since: undefined,
                })
              }
            >
              Reset
            </SidebarGroupAction>
          )}
          <SidebarGroupContent className="flex flex-col gap-3 px-2 pt-1">
            <FilterRow label="Sort">
              {sortOptionsFor(parsed.query).map((value) => (
                <Chip
                  key={value}
                  active={effectiveSort(filters.sort, parsed.query) === value}
                  onClick={() => onFiltersChange({ sort: value })}
                >
                  {SORT_LABELS[value]}
                </Chip>
              ))}
            </FilterRow>
            <FilterRow label="Posted">
              {SINCE_OPTIONS.map((option) => (
                <Chip
                  key={option.label}
                  active={filters.since === option.value}
                  onClick={() => onFiltersChange({ since: option.value })}
                >
                  {option.label}
                </Chip>
              ))}
            </FilterRow>
            <FilterRow label="Content">
              <Chip
                active={filters.media}
                onClick={() => onFiltersChange({ media: !filters.media })}
              >
                Has media
              </Chip>
            </FilterRow>
          </SidebarGroupContent>
        </SidebarGroup>

        <RankedGroup
          label="Top tags"
          loading={!stats}
          items={(stats?.topTags ?? []).map((item) => ({
            key: item.tag,
            label: `#${item.tag}`,
            count: item.count,
            active: activeTags.has(item.tag.toLowerCase()),
            onSelect: () => toggleToken("tag", item.tag),
          }))}
        />
        <RankedGroup
          label="Top authors"
          loading={!stats}
          items={(stats?.topAuthors ?? []).map((item) => ({
            key: item.screenName,
            label: item.authorName ?? `@${item.screenName}`,
            sublabel: `@${item.screenName}`,
            count: item.count,
            active: activeAuthors.has(item.screenName.toLowerCase()),
            onSelect: () => toggleToken("author", item.screenName),
          }))}
        />
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  )
}

function StatTile({ label, value }: { label: string; value?: number }) {
  return (
    <div className="rounded-lg bg-sidebar-accent/60 px-2.5 py-2">
      <dt className="text-[0.7rem] text-sidebar-foreground/60">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums">
        {value === undefined ? (
          <span className="my-0.5 block h-4 w-12 animate-pulse rounded bg-sidebar-foreground/10" />
        ) : (
          numberFormat.format(value)
        )}
      </dd>
    </div>
  )
}

function FilterRow({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[0.7rem] text-sidebar-foreground/60">{label}</span>
      <div className="flex flex-wrap gap-1">{children}</div>
    </div>
  )
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs transition-colors",
        active
          ? "border-transparent bg-sidebar-primary text-sidebar-primary-foreground"
          : "border-sidebar-border text-sidebar-foreground/80 hover:bg-sidebar-accent"
      )}
    >
      {children}
    </button>
  )
}

type RankedItem = {
  key: string
  label: string
  sublabel?: string
  count: number
  active: boolean
  onSelect: () => void
}

function RankedGroup({
  label,
  items,
  loading,
}: {
  label: string
  items: Array<RankedItem>
  loading: boolean
}) {
  const max = Math.max(1, ...items.map((item) => item.count))

  return (
    <SidebarGroup>
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarMenu>
        {loading &&
          Array.from({ length: 5 }, (_, index) => (
            <SidebarMenuItem key={index}>
              <SidebarMenuSkeleton />
            </SidebarMenuItem>
          ))}
        {items.map((item) => (
          <SidebarMenuItem key={item.key}>
            <SidebarMenuButton
              isActive={item.active}
              tooltip={item.sublabel ?? item.label}
              onClick={item.onSelect}
              className="relative"
            >
              {/* Share of the leader, so the list reads as a ranking. */}
              <span
                aria-hidden
                className="absolute inset-y-1 left-1 rounded-md bg-sidebar-primary/10"
                style={{ width: `calc(${(item.count / max) * 100}% - 0.5rem)` }}
              />
              <span className="relative min-w-0 truncate">
                {item.label}
                {item.sublabel && item.sublabel !== item.label && (
                  <span className="ml-1 text-xs text-sidebar-foreground/50">
                    {item.sublabel}
                  </span>
                )}
              </span>
            </SidebarMenuButton>
            <SidebarMenuBadge className="tabular-nums">
              {numberFormat.format(item.count)}
            </SidebarMenuBadge>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  )
}
