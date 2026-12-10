import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { NO_TURN_FILTERS } from '@shared/turn-filter'
import { useTurnList } from '@renderer/features/sessions/detail/turns/useTurnList'
import { installApi, turnSummary, turnsPage } from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
  api.transcript.turns.mockImplementation(({ offset, limit }: { offset: number; limit: number }) =>
    Promise.resolve(
      turnsPage(
        Array.from({ length: Math.min(limit, 300 - offset) }, (_, i) =>
          turnSummary({ turnId: `u${offset + i}`, number: offset + i + 1 })
        ),
        { total: 300, matched: 300 }
      )
    )
  )
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const loaded = (r: { current: ReturnType<typeof useTurnList> }): number =>
  r.current.state.status === 'ready' && r.current.state.data.mode === 'file'
    ? r.current.state.data.turns.length
    : -1

/** Asks for a turn and waits for the answer; waiting inside act would stop the list from rendering. */
async function ensure(
  r: { current: ReturnType<typeof useTurnList> },
  target: Parameters<ReturnType<typeof useTurnList>['ensureLoaded']>[0]
): Promise<boolean> {
  let answer: boolean | undefined
  let promise: Promise<boolean> = Promise.resolve(false)
  act(() => {
    promise = r.current.ensureLoaded(target)
    void promise.then((v) => (answer = v))
  })
  await waitFor(() => expect(answer).not.toBeUndefined())
  return answer!
}

describe('useTurnList.ensureLoaded', () => {
  it('pages until the turn is in the list, sized by its index', async () => {
    const { result } = renderHook(() => useTurnList('s1', NO_TURN_FILTERS, 0))
    await waitFor(() => expect(loaded(result)).toBe(100))
    expect(await ensure(result, { turnId: 'u250', index: 250 })).toBe(true)
    expect(loaded(result)).toBeGreaterThan(250)
    expect(api.transcript.turns.mock.calls[1][0]).toMatchObject({ offset: 100, limit: 151 })
  })

  it('resolves true for a turn already loaded, and false for one that does not exist', async () => {
    const { result } = renderHook(() => useTurnList('s1', NO_TURN_FILTERS, 0))
    await waitFor(() => expect(loaded(result)).toBe(100))
    expect(await ensure(result, { turnId: 'u5' })).toBe(true)
    expect(await ensure(result, { turnId: 'nope' })).toBe(false)
    expect(loaded(result)).toBe(300)
  })

  it('gives up when the list cannot be loaded', async () => {
    api.transcript.turns.mockResolvedValue({ ok: false, error: 'not_found' })
    const { result } = renderHook(() => useTurnList('s1', NO_TURN_FILTERS, 0))
    expect(await ensure(result, { turnId: 'u1' })).toBe(false)
  })

  it('ignores a page that arrives for an older list', async () => {
    const releases: (() => void)[] = []
    api.transcript.turns.mockImplementation(
      ({ offset, limit }: { offset: number; limit: number }) =>
        offset === 0
          ? Promise.resolve(
              turnsPage(
                Array.from({ length: limit }, (_, i) =>
                  turnSummary({ turnId: `u${i}`, number: i + 1 })
                ),
                { total: 300, matched: 300 }
              )
            )
          : new Promise((resolve) => {
              releases.push(() =>
                resolve(
                  turnsPage([turnSummary({ turnId: 'late', number: 999 })], {
                    total: 300,
                    matched: 300
                  })
                )
              )
            })
    )
    const { result, rerender } = renderHook(
      ({ refresh }) => useTurnList('s1', NO_TURN_FILTERS, refresh),
      { initialProps: { refresh: 0 } }
    )
    await waitFor(() => expect(loaded(result)).toBe(100))
    act(() => void result.current.ensureLoaded({ turnId: 'u200', index: 200 }))
    await waitFor(() => expect(releases).toHaveLength(1))
    rerender({ refresh: 1 })
    await waitFor(() => expect(loaded(result)).toBe(100))
    await act(async () => releases[0]())
    expect(loaded(result)).toBe(100)
  })

  it('stops paging for a caller that aborted, and answers it false', async () => {
    const { result } = renderHook(() => useTurnList('s1', NO_TURN_FILTERS, 0))
    await waitFor(() => expect(loaded(result)).toBe(100))
    const stop = new AbortController()
    stop.abort()
    let answer: boolean | undefined
    act(
      () =>
        void result.current.ensureLoaded({ turnId: 'nope' }, stop.signal).then((v) => (answer = v))
    )
    await waitFor(() => expect(answer).toBe(false))
    expect(api.transcript.turns).toHaveBeenCalledTimes(1)
    expect(loaded(result)).toBe(100)
  })
})
