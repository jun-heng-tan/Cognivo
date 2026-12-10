import { useCallback, useEffect, useState } from 'react'
import type { SessionListPage, SessionListQuery } from '../../../../shared/ipc-contract'
import { ipc } from '../../lib/ipc'

export interface SessionListState {
  /** The last page loaded; kept while the next one loads. */
  data: SessionListPage | null
  loading: boolean
  failed: boolean
  /** Main refused because consent is not granted. */
  noConsent: boolean
  retry: () => void
}

interface Settled {
  key: string
  data: SessionListPage | null
  failed: boolean
  noConsent: boolean
}

/** Loads one page of sessions; refetches when the query or refreshKey changes. */
export function useSessionList(
  query: SessionListQuery,
  refreshKey: number,
  enabled = true
): SessionListState {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled>({
    key: '',
    data: null,
    failed: false,
    noConsent: false
  })
  const key = `${JSON.stringify(query)}:${refreshKey}:${attempt}`

  useEffect(() => {
    if (!enabled) return
    let stale = false
    ipc.sessions
      .list(query)
      .then((result) => {
        if (stale) return
        if (result.ok) setSettled({ key, data: result.data, failed: false, noConsent: false })
        else setSettled({ key, data: null, failed: false, noConsent: true })
      })
      .catch(() => {
        if (!stale) setSettled((prev) => ({ key, data: prev.data, failed: true, noConsent: false }))
      })
    return () => {
      stale = true
    }
  }, [query, key, enabled])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return {
    data: settled.data,
    loading: enabled && settled.key !== key,
    failed: settled.failed,
    noConsent: settled.noConsent,
    retry
  }
}
