import { useCallback, useEffect, useState } from 'react'
import type { SessionDetail } from '../../../../../shared/ipc-contract'
import { ipc } from '../../../lib/ipc'

export interface SessionDetailState {
  data: SessionDetail | null
  loading: boolean
  failed: boolean
  notFound: boolean
  noConsent: boolean
  retry: () => void
  /** Replaces the loaded detail, for example with the one Update returned. */
  replace: (detail: SessionDetail) => void
}

interface Settled {
  key: string
  data: SessionDetail | null
  failed: boolean
  notFound: boolean
  noConsent: boolean
}

/** Loads one session's detail; refetches when the id or refreshKey changes. */
export function useSessionDetail(sessionId: string, refreshKey: number): SessionDetailState {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled>({
    key: '',
    data: null,
    failed: false,
    notFound: false,
    noConsent: false
  })
  const key = `${sessionId}:${refreshKey}:${attempt}`

  useEffect(() => {
    let stale = false
    ipc.sessions
      .get(sessionId)
      .then((r) => {
        if (stale) return
        if (r.ok)
          setSettled({ key, data: r.data, failed: false, notFound: false, noConsent: false })
        else
          setSettled({
            key,
            data: null,
            failed: false,
            notFound: r.error === 'not_found',
            noConsent: r.error === 'no_consent'
          })
      })
      .catch(() => {
        if (!stale)
          setSettled((prev) => ({
            key,
            data: prev.data?.sessionId === sessionId ? prev.data : null,
            failed: true,
            notFound: false,
            noConsent: false
          }))
      })
    return () => {
      stale = true
    }
  }, [sessionId, key])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const replace = useCallback(
    (detail: SessionDetail) => setSettled((prev) => ({ ...prev, data: detail })),
    []
  )
  return {
    data: settled.data?.sessionId === sessionId ? settled.data : null,
    loading: settled.key !== key,
    failed: settled.failed,
    notFound: settled.notFound,
    noConsent: settled.noConsent,
    retry,
    replace
  }
}
