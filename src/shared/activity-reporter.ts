/** Coalesce activity without losing the last interaction in a burst. */
export function createActivityReporter(report: () => void, intervalMs = 15_000): {
  activity: () => void
  dispose: () => void
} {
  let lastReport = -Infinity
  let pending: ReturnType<typeof setTimeout> | undefined

  function send(): void {
    pending = undefined
    lastReport = Date.now()
    report()
  }

  return {
    activity() {
      const remaining = intervalMs - (Date.now() - lastReport)
      if (remaining <= 0) {
        if (pending !== undefined) clearTimeout(pending)
        send()
      } else if (pending === undefined) {
        pending = setTimeout(send, remaining)
      }
    },
    dispose() {
      if (pending !== undefined) clearTimeout(pending)
      pending = undefined
    }
  }
}
