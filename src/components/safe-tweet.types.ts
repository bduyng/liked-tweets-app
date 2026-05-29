import type * as React from "react"

export type SafeTweetProps = {
  id: string
  apiUrl?: string
  fallback?: React.ReactNode
  fetchOptions?: RequestInit
  onError?: (error?: unknown) => React.ReactNode
}
