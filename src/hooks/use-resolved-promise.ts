import * as React from "react"

export function useResolvedPromise<T>(promise: Promise<T>): T | null {
  const [value, setValue] = React.useState<T | null>(null)

  React.useEffect(() => {
    let active = true
    void promise.then((resolved) => {
      if (active) setValue(() => resolved)
    })
    return () => {
      active = false
    }
  }, [promise])

  return value
}
