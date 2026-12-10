import { useEffect, useState } from 'react'
import type { CallPage, CallSort } from '../../../../../../shared/ipc-contract'
import { ipc } from '../../../../lib/ipc'
import type { CallFilters } from '../../useSessionsState'

/** While loading, `page` is the previous result (null at first), so the list does not jump on a new filter. */
export type CallsState =
  | { status: 'loading'; page: CallPage | null }
  | { status: 'failed' }
  | { status: 'ready'; page: CallPage }

/** Loads the session's calls for these filters and sort; refetches when any of them or refreshKey changes. */
export function useCalls(
  sessionId: string,
  filters: CallFilters,
  sort: CallSort,
  refreshKey: number
): CallsState {
  const key = JSON.stringify([sessionId, filters, sort, refreshKey])
  const [settled, setSettled] = useState<{ key: string; state: CallsState }>({
    key: '',
    state: { status: 'loading', page: null }
  })
  useEffect(() => {
    let stale = false
    ipc.sessions
      .calls({ sessionId, ...filters, sort })
      .then((r) => {
        if (!stale)
          setSettled({
            key,
            state: r.ok ? { status: 'ready', page: r.data } : { status: 'failed' }
          })
      })
      .catch(() => {
        if (!stale) setSettled({ key, state: { status: 'failed' } })
      })
    return () => {
      stale = true
    }
    // `key` stands for every input.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  if (settled.key === key) return settled.state
  return { status: 'loading', page: settled.state.status === 'ready' ? settled.state.page : null }
}
