import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActivityReporter } from '../../src/shared/activity-reporter'

describe('activity reporting', () => {
  afterEach(() => vi.useRealTimers())

  it('reports the last interaction in a throttled burst', () => {
    vi.useFakeTimers()
    const report = vi.fn()
    const reporter = createActivityReporter(report)
    reporter.activity()
    vi.advanceTimersByTime(14_000)
    reporter.activity()
    expect(report).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1_000)
    expect(report).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(30_000)
    expect(report).toHaveBeenCalledTimes(2)
    reporter.dispose()
  })

  it('cancels a pending report when disposed', () => {
    vi.useFakeTimers()
    const report = vi.fn()
    const reporter = createActivityReporter(report)
    reporter.activity()
    reporter.activity()
    reporter.dispose()
    vi.advanceTimersByTime(15_000)
    expect(report).toHaveBeenCalledOnce()
  })
})
