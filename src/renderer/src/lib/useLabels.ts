import { useCallback, useEffect, useState } from 'react'
import type { LabelSummary } from '../../../shared/ipc-contract'
import { ipc } from './ipc'

export interface LabelsState {
  /** The last summary loaded; kept while the next one loads. */
  data: LabelSummary | null
  failed: boolean
  noConsent: boolean
  reload: () => void
}

/** Every label name and its session count; refetches when refreshKey changes. */
export function useLabels(refreshKey: number, enabled = true): LabelsState {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<Omit<LabelsState, 'reload'>>({
    data: null,
    failed: false,
    noConsent: false
  })
  useEffect(() => {
    if (!enabled) return
    let stale = false
    ipc.labels
      .list()
      .then((r) => {
        if (stale) return
        if (r.ok) setState({ data: r.data, failed: false, noConsent: false })
        else setState({ data: null, failed: false, noConsent: true })
      })
      .catch(() => {
        if (!stale) setState((prev) => ({ data: prev.data, failed: true, noConsent: false }))
      })
    return () => {
      stale = true
    }
  }, [refreshKey, attempt, enabled])
  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...state, reload }
}
