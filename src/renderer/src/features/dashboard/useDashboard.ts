import { useCallback, useEffect, useState } from 'react'
import type { DashboardData, DashboardSelection } from '../../../../shared/ipc-contract'
import { ipc } from '../../lib/ipc'

export interface DashboardState {
  data: DashboardData | null
  loading: boolean
  failed: boolean
  /** Main refused because consent is not granted. */
  noConsent: boolean
  retry: () => void
}

function selectionKey(s: DashboardSelection): string {
  return s.range === 'custom' ? `custom:${s.from}:${s.to}` : s.range
}

interface Settled {
  key: string
  data: DashboardData | null
  failed: boolean
  noConsent: boolean
}

/** Loads the dashboard for a period; refetches when the period or refreshKey changes. */
export function useDashboard(range: DashboardSelection, refreshKey: number): DashboardState {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled>({
    key: '',
    data: null,
    failed: false,
    noConsent: false
  })
  const key = `${selectionKey(range)}:${refreshKey}:${attempt}`

  useEffect(() => {
    let stale = false
    ipc
      .dashboardGet(range)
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
  }, [range, key])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return {
    data: settled.data,
    loading: settled.key !== key,
    failed: settled.failed,
    noConsent: settled.noConsent,
    retry
  }
}
