import { useCallback, useEffect, useState } from 'react'
import type { DashboardSelection, ProjectDetail } from '@shared/ipc-contract'
import { selectionKey } from '../../app/ranges'
import { ipc } from '../../data/ipc'

export interface ProjectDetailState {
  /** The last detail loaded for this project; kept while the next loads and after a failed refresh. */
  data: ProjectDetail | null
  loading: boolean
  failed: boolean
  /** Main refused because consent is not granted. */
  noConsent: boolean
  /** No project has this name any more (renamed or deleted in Labels, PD7). */
  notFound: boolean
  retry: () => void
}

interface Settled {
  key: string
  project: string
  data: ProjectDetail | null
  failed: boolean
  noConsent: boolean
  notFound: boolean
}

const EMPTY: Settled = {
  key: '',
  project: '',
  data: null,
  failed: false,
  noConsent: false,
  notFound: false
}

/** Loads one project's detail; refetches when the period, the project or refreshKey changes. */
export function useProjectDetail(
  range: DashboardSelection,
  project: string,
  refreshKey: number,
  enabled = true
): ProjectDetailState {
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Settled>(EMPTY)
  const key = `${selectionKey(range)}:${project}:${refreshKey}:${attempt}`

  useEffect(() => {
    if (!enabled) return
    let stale = false
    ipc.projects
      .detail({ selection: range, project })
      .then((result) => {
        if (stale) return
        if (result.ok) setSettled({ ...EMPTY, key, project, data: result.data })
        else if (result.error === 'not_found')
          setSettled({ ...EMPTY, key, project, notFound: true })
        else setSettled({ ...EMPTY, key, project, noConsent: true })
      })
      .catch(() => {
        if (stale) return
        setSettled((prev) => ({
          ...EMPTY,
          key,
          project,
          // Keep the last figures only when they are this project's.
          data: prev.project === project ? prev.data : null,
          failed: true
        }))
      })
    return () => {
      stale = true
    }
  }, [range, project, key, enabled])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const mine = settled.project === project
  return {
    data: mine ? settled.data : null,
    loading: enabled && settled.key !== key,
    failed: mine && settled.failed,
    noConsent: mine && settled.noConsent,
    notFound: mine && settled.notFound,
    retry
  }
}
