import { Search01Icon } from "@hugeicons/core-free-icons"
import { HugeiconsIcon } from "@hugeicons/react"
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
}

export function SearchInput({
  value,
  onChange,
  resultCount,
  className,
}: SearchInputProps) {
  return (
    <InputGroup className={cn("max-w-full", className)}>
      <InputGroupInput
        placeholder="Search...  #tag  @author"
        value={value}
        onChange={(e) => onChange(e.target.value)}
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
  )
}
