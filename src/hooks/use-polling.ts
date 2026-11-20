import * as React from "react"

export function usePolling(poll: () => Promise<void>, intervalMs: number) {
  const pollEvent = React.useEffectEvent(poll)
  const inFlightRef = React.useRef(false)

  React.useEffect(() => {
    const run = async () => {
      if (inFlightRef.current) return
      inFlightRef.current = true
      try {
        await pollEvent()
      } finally {
        inFlightRef.current = false
      }
    }

    void run()
    const interval = setInterval(run, intervalMs)
    return () => clearInterval(interval)
  }, [intervalMs])
}
