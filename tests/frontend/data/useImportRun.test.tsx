import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import type { ImportRunStatus } from '@shared/ipc-contract'
import { useImportRun } from '@renderer/data/useImportRun'

const status = (state: ImportRunStatus['state']): ImportRunStatus => ({
  state,
  job: 'sync',
  recalc: null,
  progress: null,
  summary: null,
  error: null,
  lastSyncedAt: null,
  sourcesChangedSinceSync: false
})

function install(first: ImportRunStatus['state']) {
  const api = {
    import: {
      status: vi.fn().mockResolvedValue(status(first)),
      start: vi.fn().mockResolvedValue({ started: true })
    }
  }
  ;(window as unknown as { api: unknown }).api = api
  return api
}

const flush = (): Promise<void> => act(async () => {})

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useImportRun polling', () => {
  it('schedules no timer while idle', async () => {
    const api = install('idle')
    renderHook(() => useImportRun(true, vi.fn()))
    await flush()
    expect(api.import.status).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
    await act(async () => vi.advanceTimersByTimeAsync(5000))
    expect(api.import.status).toHaveBeenCalledTimes(1)
  })

  it('polls when already running at mount, and stops when done', async () => {
    const api = install('running')
    const onDone = vi.fn()
    renderHook(() => useImportRun(true, onDone))
    await flush()
    expect(vi.getTimerCount()).toBe(1)
    api.import.status.mockResolvedValue(status('done'))
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('start() begins polling from idle', async () => {
    const api = install('idle')
    const { result } = renderHook(() => useImportRun(true, vi.fn()))
    await flush()
    api.import.status.mockResolvedValue(status('running'))
    act(() => result.current.start())
    await flush()
    expect(api.import.start).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)
  })

  for (const end of ['done', 'cancelled', 'error'] as const) {
    it(`calls onDone when a run ends as ${end}`, async () => {
      const api = install('running')
      const onDone = vi.fn()
      renderHook(() => useImportRun(true, onDone))
      await flush()
      api.import.status.mockResolvedValue(status(end))
      await act(async () => vi.advanceTimersByTimeAsync(1000))
      expect(onDone).toHaveBeenCalledTimes(1)
    })
  }

  it('surfaces already_running and no_sources from start()', async () => {
    const api = install('idle')
    const { result } = renderHook(() => useImportRun(true, vi.fn()))
    await flush()
    api.import.start.mockResolvedValue({ started: false, reason: 'already_running' })
    act(() => result.current.start())
    await flush()
    expect(result.current.startProblemCode).toBe('already_running')
    expect(result.current.startProblem).toContain('already running')

    api.import.start.mockResolvedValue({ started: false, reason: 'no_sources' })
    await flush()
    act(() => result.current.start())
    await flush()
    expect(result.current.startProblemCode).toBe('no_sources')
    expect(result.current.startProblem).toContain('Sources & sync')
  })
})
