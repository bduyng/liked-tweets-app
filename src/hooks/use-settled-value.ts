import * as React from "react"

export function useSettledValue<T>(
  value: T,
  delayMs: number,
  onSettle: (value: T) => void
) {
  const onSettleEvent = React.useEffectEvent(onSettle)

  React.useEffect(() => {
    const timeout = setTimeout(() => onSettleEvent(value), delayMs)
    return () => clearTimeout(timeout)
  }, [value, delayMs])
}
