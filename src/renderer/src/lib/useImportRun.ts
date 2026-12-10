import { useCallback, useEffect, useRef, useState } from 'react'
import type { ImportRunStatus, ImportStartResult } from '../../../shared/ipc-contract'
import { ipc } from './ipc'

const POLL_MS = 1000

export interface ImportRun {
  status: ImportRunStatus | null
  /** Message when the start request was refused or failed. */
  startProblem: string | null
  /** Why start() was refused, so a page can offer the right next step. */
  startProblemCode: StartProblemCode | null
  start: () => void
  /** Reads the status once now (for example after sources changed). Polls on only if running. */
  refresh: () => void
}

export type StartProblemCode = 'no_consent' | 'already_running' | 'no_sources' | 'failed'

const PROBLEM_TEXT: Record<StartProblemCode, string> = {
  no_consent: 'Allow access to your Claude Code history before syncing.',
  already_running: 'A sync is already running. It will finish on its own.',
  no_sources: 'No Claude folders are set up yet. Add one in Sources & sync, then sync again.',
  failed: 'The sync could not be started. Try again.'
}

const FINISHED = new Set<ImportRunStatus['state']>(['done', 'cancelled', 'error'])

/**
 * Polls the import status, only while a sync is running. Calls onDone when a run that was running
 * finishes (done, cancelled or error) so the page can refresh its data.
 */
export function useImportRun(enabled: boolean, onDone: () => void): ImportRun {
  const [status, setStatus] = useState<ImportRunStatus | null>(null)
  const [problem, setProblem] = useState<StartProblemCode | null>(null)
  const prev = useRef<ImportRunStatus['state'] | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const stopped = useRef(false)
  const starting = useRef(false)
  const onDoneRef = useRef(onDone)
  useEffect(() => {
    onDoneRef.current = onDone
  })

  const pollRef = useRef<() => void>(() => {})
  const poll = useCallback((): void => {
    clearTimeout(timer.current)
    ipc
      .importStatus()
      .then((s) => {
        if (stopped.current) return
        if (prev.current === 'running' && FINISHED.has(s.state)) onDoneRef.current()
        prev.current = s.state
        setStatus(s)
        if (s.state === 'running') timer.current = setTimeout(() => pollRef.current(), POLL_MS)
      })
      .catch(() => {
        // Keep trying only when we know a run is in progress.
        if (!stopped.current && prev.current === 'running')
          timer.current = setTimeout(() => pollRef.current(), POLL_MS)
      })
  }, [])
  useEffect(() => {
    pollRef.current = poll
  }, [poll])

  useEffect(() => {
    if (!enabled) return
    stopped.current = false
    poll()
    return () => {
      stopped.current = true
      clearTimeout(timer.current)
    }
  }, [enabled, poll])

  const start = useCallback((): void => {
    if (starting.current || prev.current === 'running') return
    starting.current = true
    setProblem(null)
    ipc
      .importStart()
      .then((r: ImportStartResult) => {
        if (!r.started && r.reason) setProblem(r.reason)
        if (r.started || r.reason === 'already_running') prev.current = 'running'
        poll()
      })
      .catch(() => setProblem('failed'))
      .finally(() => {
        starting.current = false
      })
  }, [poll])

  return {
    status,
    startProblem: problem ? PROBLEM_TEXT[problem] : null,
    startProblemCode: problem,
    start,
    refresh: poll
  }
}
