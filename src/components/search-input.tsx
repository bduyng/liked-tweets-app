import * as React from "react"

import {
  Bookmark02Icon,
  Cancel01Icon,
  Clock01Icon,
  PinIcon,
  PinOffIcon,
  Search01Icon,
} from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"

import type { SearchHistoryEntry } from "@/lib/search-history"
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group"
import { cn } from "@/lib/utils"

interface SearchInputProps {
  value: string
  onChange: (value: string) => void
  resultCount?: number
  className?: string
  pinned?: Array<SearchHistoryEntry>
  recent?: Array<SearchHistoryEntry>
  onSaveSearch?: (query: string) => void
  onTogglePin?: (query: string) => void
  onDeleteSearch?: (query: string) => void
  onClearHistory?: () => void
}

export function SearchInput({
  value,
  onChange,
  resultCount,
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

  const close = () => setOpen(false)

  const select = (query: string) => {
    onChange(query)
    onSaveSearch?.(query)
    close()
    inputRef.current?.blur()
  }

  return (
    <div
      className="relative w-full"
      // Focus events bubble here, so the panel stays open while tabbing
      // through the history and closes only when focus leaves the search.
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          close()
        }
      }}
    >
      <InputGroup className={cn("max-w-full", className)}>
        <InputGroupInput
          ref={inputRef}
          placeholder="Search...  #tag  @author"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              const query = value.trim()
              if (!query) return
              onSaveSearch?.(query)
              close()
              inputRef.current?.blur()
            }
            if (event.key === "Escape") {
              close()
              inputRef.current?.blur()
            }
          }}
        />
        <InputGroupAddon>
          <HugeiconsIcon icon={Search01Icon} strokeWidth={2} />
        </InputGroupAddon>
        {resultCount !== undefined && (
          <InputGroupAddon align="inline-end">
            {resultCount} results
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
                No searches yet. Try a topic, #tag or @author.
              </p>
            )}
          </div>
          <div className="border-t px-3 py-2 text-xs text-muted-foreground">
            Searches are saved automatically
          </div>
        </div>
      )}
    </div>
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
