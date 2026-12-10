import type { TranscriptEntry } from '../../../../../../shared/ipc-contract'

/**
 * The call keys of the subagent runs that must be open to show `callKey`: the runs enclosing it, outermost first,
 * and the run itself when `callKey` is an Agent call. Empty when the call is on the main thread or not found.
 */
export function subagentPath(entries: readonly TranscriptEntry[], callKey: string): string[] {
  for (const e of entries) {
    if (e.kind === 'tool' && e.callKey === callKey) return []
    if (e.kind !== 'subagent') continue
    if (e.callKey === callKey) return [e.callKey]
    if (e.entries && containsCall(e.entries, callKey))
      return [e.callKey, ...subagentPath(e.entries, callKey)]
  }
  return []
}

function containsCall(entries: readonly TranscriptEntry[], callKey: string): boolean {
  return entries.some(
    (e) =>
      ((e.kind === 'tool' || e.kind === 'subagent') && e.callKey === callKey) ||
      (e.kind === 'subagent' && e.entries !== null && containsCall(e.entries, callKey))
  )
}
