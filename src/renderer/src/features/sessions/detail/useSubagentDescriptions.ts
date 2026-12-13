import { useEffect, useState } from 'react'
import { ipc } from '@renderer/data/ipc'

/** 'loading', 'failed', or the description by agent id (null when there is none). */
export type SubagentDescriptions = 'loading' | 'failed' | Record<string, string | null>

/** Reads descriptions from Claude Code's files on demand; skipped when the session has no subagents. */
export function useSubagentDescriptions(sessionId: string, runs: number): SubagentDescriptions {
  const key = `${sessionId}:${runs}`
  const [settled, setSettled] = useState<{ key: string; value: SubagentDescriptions }>({
    key: '',
    value: 'loading'
  })
  useEffect(() => {
    if (runs === 0) return
    let stale = false
    ipc.sessions
      .subagentDescriptions(sessionId)
      .then((r) => {
        if (!stale) setSettled({ key, value: r.ok ? r.data : 'failed' })
      })
      .catch(() => {
        if (!stale) setSettled({ key, value: 'failed' })
      })
    return () => {
      stale = true
    }
  }, [sessionId, runs, key])
  return settled.key === key ? settled.value : 'loading'
}
