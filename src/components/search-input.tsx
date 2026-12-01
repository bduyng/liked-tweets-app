import * as React from "react"

import {
  ArrowDown01Icon,
  Bookmark02Icon,
  Cancel01Icon,
  Clock01Icon,
  PinIcon,
  PinOffIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import type { SearchHistoryEntry } from "@/lib/search-history"
import type { SortOrder } from "@/lib/feed-filters"
import { MAX_RESULTS, SORT_LABELS } from "@/lib/feed-filters"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { cn } from "@/lib/utils"

interface SearchInputProps {
  value: string
  onChange: (value: string) => void
  /** Matches for the current query; shown in the bar while searching. */
  resultCount?: number
  /** Current order; the picker shows only while searching. */
  sort?: SortOrder
  sortOptions?: Array<SortOrder>
  onSortChange?: (sort: SortOrder) => void
  className?: string
  pinned?: Array<SearchHistoryEntry>
  recent?: Array<SearchHistoryEntry>
  onSaveSearch?: (query: string) => void
  onTogglePin?: (query: string) => void
  onDeleteSearch?: (query: string) => void
  onClearHistory?: () => void
}

/**
 * Empty, the bar is bare: syntax hints and history wait in the panel that
 * opens on focus. While searching, the result count and sort sit in the bar.
 */
export function SearchInput({
  value,
  onChange,
  resultCount,
  sort,
  sortOptions = [],
  onSortChange,
  className,
  pinned = [],
  recent = [],
  onSaveSearch,
  onTogglePin,
  onDeleteSearch,
  onClearHistory,
}: SearchInputProps) {
  const [open, setOpen] = React.useState(false)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const hasHistory = pinned.length > 0 || recent.length > 0
  const isSearching = value.trim() !== ""

  const dismiss = () => {
    setOpen(false)
    inputRef.current?.blur()
  }

  const select = (query: string) => {
    onChange(query)
    onSaveSearch?.(query)
    dismiss()
  }

  // Start a #tag / @author token at the end of the query, keeping focus.
  const insertToken = (prefix: string) => {
    const base = value.trimEnd()
    onChange(base ? `${base} ${prefix}` : prefix)
    inputRef.current?.focus()
  }

  return (
    <div
      className="relative w-full"
      // Focus events bubble here, so the panel stays open while tabbing
      // through it and closes only when focus leaves the search.
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false)
        }
      }}
    >
      <InputGroup className={cn("max-w-full", className)}>
        <InputGroupInput
          ref={inputRef}
          type="search"
          placeholder="Search likes"
          aria-label="Search liked tweets"
          enterKeyHint="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              const query = value.trim()
              if (!query) return
              onSaveSearch?.(query)
              dismiss()
            }
            if (event.key === "Escape") dismiss()
          }}
          className="[&::-webkit-search-cancel-button]:hidden"
        />
        <InputGroupAddon>
          {isSearching ? (
            <ClearSearchButton
              onClear={() => {
                onChange("")
                dismiss()
              }}
            />
          ) : (
            <HugeiconsIcon icon={Search01Icon} strokeWidth={2} />
          )}
        </InputGroupAddon>
        {isSearching && resultCount !== undefined && (
          <InputGroupAddon align="inline-end">
            <ResultCount count={resultCount} />
            {/* Sorting lives in the sidebar too, but that is often closed
                while searching; keep the choice next to the results. */}
            {sort && onSortChange && sortOptions.length > 1 && (
              <SortPicker
                sort={sort}
                options={sortOptions}
                onChange={onSortChange}
              />
            )}
          </InputGroupAddon>
        )}
      </InputGroup>

      {open && (
        <div
          className="absolute inset-x-0 top-full z-50 mt-2 overflow-hidden rounded-2xl bg-popover text-popover-foreground shadow-2xl ring-1 ring-foreground/5"
          // Keep focus in the input while clicking the panel; otherwise the
          // input's blur would close the panel before the click lands.
          onMouseDown={(event) => event.preventDefault()}
        >
          <div className="max-h-[min(60vh,24rem)] overflow-y-auto p-1.5">
            {hasHistory ? (
              <>
                {pinned.length > 0 && (
                  <HistoryGroup label="Bookmarks">
                    {pinned.map((item) => (
                      <HistoryRow
                        key={item.query}
                        item={item}
                        onSelect={select}
                        onTogglePin={onTogglePin}
                        onDelete={onDeleteSearch}
                      />
                    ))}
                  </HistoryGroup>
                )}
                {recent.length > 0 && (
                  <HistoryGroup
                    label="Recent"
                    action={
                      onClearHistory && (
                        <button
                          type="button"
                          onClick={onClearHistory}
                          title="Clear recent searches"
                          className="rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
                        >
                          Clear
                        </button>
                      )
                    }
                  >
                    {recent.map((item) => (
                      <HistoryRow
                        key={item.query}
                        item={item}
                        onSelect={select}
                        onTogglePin={onTogglePin}
                        onDelete={onDeleteSearch}
                      />
                    ))}
                  </HistoryGroup>
                )}
              </>
            ) : (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                No searches yet
              </p>
            )}
          </div>
          <div className="flex items-center gap-1.5 border-t px-3 py-2 text-xs text-muted-foreground">
            <span>Filter by</span>
            <TokenHint label="#tag" onClick={() => insertToken("#")} />
            <TokenHint label="@author" onClick={() => insertToken("@")} />
          </div>
        </div>
      )}
    </div>
  )
}

function TokenHint({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-foreground/80 transition-colors hover:bg-accent hover:text-foreground"
    >
      {label}
    </button>
  )
}

function HistoryGroup({
  label,
  action,
  children,
}: {
  label: string
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <div className="pb-1">
      <div className="flex items-center justify-between px-2 pt-1.5 pb-1">
        <span className="text-[0.7rem] font-medium tracking-wide text-muted-foreground uppercase">
          {label}
        </span>
        {action}
      </div>
      {children}
    </div>
  )
}

function HistoryRow({
  item,
  onSelect,
  onTogglePin,
  onDelete,
}: {
  item: SearchHistoryEntry
  onSelect: (query: string) => void
  onTogglePin?: (query: string) => void
  onDelete?: (query: string) => void
}) {
  return (
    <div className="group flex items-center gap-0.5 rounded-xl pr-1 hover:bg-accent">
      <button
        type="button"
        onClick={() => onSelect(item.query)}
        className="flex min-w-0 flex-1 items-center gap-2 px-2 py-2 text-left text-sm"
      >
        <HugeiconsIcon
          icon={item.pinned ? Bookmark02Icon : Clock01Icon}
          strokeWidth={2}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="truncate">{item.query}</span>
      </button>
      {onTogglePin && (
        <button
          type="button"
          onClick={() => onTogglePin(item.query)}
          aria-label={
            item.pinned
              ? `Unpin ${item.query}`
              : `Pin ${item.query} as a bookmark`
          }
          title={item.pinned ? "Unpin" : "Pin as bookmark"}
          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-background hover:text-foreground"
        >
          <HugeiconsIcon
            icon={item.pinned ? PinOffIcon : PinIcon}
            strokeWidth={2}
            className="size-4"
          />
        </button>
      )}
      {onDelete && (
        <button
          type="button"
          onClick={() => onDelete(item.query)}
          aria-label={`Remove ${item.query} from search history`}
          title="Remove from history"
          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-background hover:text-destructive"
        >
          <HugeiconsIcon
            icon={Cancel01Icon}
            strokeWidth={2}
            className="size-4"
          />
        </button>
      )}
    </div>
  )
}

/**
 * Stands in for the magnifier while results are showing: one click clears
 * the keywords and returns to the feed. Red, since it discards the search.
 */
function ClearSearchButton({ onClear }: { onClear: () => void }) {
  return (
    <button
      type="button"
      aria-label="Clear search"
      title="Clear search"
      className="-ml-1 flex size-6 items-center justify-center rounded-full bg-destructive/10 text-destructive transition-colors hover:bg-destructive hover:text-white"
      onClick={onClear}
    >
      <HugeiconsIcon
        icon={Cancel01Icon}
        strokeWidth={2.5}
        className="size-3.5"
      />
    </button>
  )
}

/** Green when a search found something, amber when it found nothing. */
function ResultCount({ count }: { count: number }) {
  const label =
    count >= MAX_RESULTS
      ? `${MAX_RESULTS.toLocaleString("en-US")}+ results`
      : `${count.toLocaleString("en-US")} ${count === 1 ? "result" : "results"}`
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 font-medium tabular-nums",
        count > 0 ? "bg-success/10 text-success" : "bg-warning/15 text-warning"
      )}
    >
      {label}
    </span>
  )
}

function SortPicker({
  sort,
  options,
  onChange,
}: {
  sort: SortOrder
  options: Array<SortOrder>
  onChange: (sort: SortOrder) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="-mr-1 flex items-center gap-0.5 rounded-full bg-info/10 px-2 py-0.5 font-medium text-info transition-colors hover:bg-info/20"
        aria-label="Sort results"
      >
        {SORT_LABELS[sort]}
        <HugeiconsIcon
          icon={ArrowDown01Icon}
          strokeWidth={2}
          className="size-3.5"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={sort}
          onValueChange={(next) => onChange(next as SortOrder)}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem key={option} value={option}>
              {SORT_LABELS[option]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
