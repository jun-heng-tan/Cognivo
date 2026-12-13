import { useCallback, useEffect, useState } from 'react'
import type { DashboardSelection, ProjectListPage } from '@shared/ipc-contract'
import { selectionKey } from '../../app/ranges'
import { ipc } from '../../data/ipc'

export interface ProjectListState {
  /** The last list loaded; kept while the next one loads and after a failed refresh. */
  data: ProjectListPage | null
  loading: boolean
  failed: boolean
  /** Main refused because consent is not granted. */
  noConsent: boolean
  retry: () => void
}

interface Settled {
  key: string
  data: ProjectListPage | null
  failed: boolean
  noConsent: boolean
}

/** Loads the Projects list for a period; refetches when the period or refreshKey changes. */
export function useProjectList(
  range: DashboardSelection,
  refreshKey: number,
  enabled = true
): ProjectListState {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled>({
    key: '',
    data: null,
    failed: false,
    noConsent: false
  })
  const key = `${selectionKey(range)}:${refreshKey}:${attempt}`

  useEffect(() => {
    if (!enabled) return
    let stale = false
    ipc.projects
      .list({ selection: range })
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
  }, [range, key, enabled])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return {
    data: settled.data,
    loading: enabled && settled.key !== key,
    failed: settled.failed,
    noConsent: settled.noConsent,
    retry
  }
}
