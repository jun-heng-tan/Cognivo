import { rmSync } from 'node:fs'

/**
 * Deletes the database file and its WAL and shared-memory companions, and
 * nothing else. Missing files are fine.
 *
 * The caller must close all connections to the database first.
 */
export function deleteDatabaseFiles(dbPath: string): void {
  for (const p of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
    rmSync(p, { force: true })
  }
}

export type ResetResult = { ok: true } | { ok: false; code: 'sync_still_running' | 'delete_failed' }

export interface ResetDeps {
  /** Absent in recovery state (no importer). */
  runner?: { shutdown: (timeoutMs?: number) => Promise<void>; status: () => { state: string } }
  /** Closes every database handle and clears the owner's references. */
  closeHandles: () => void
  deleteFiles: () => void
  /** Called after the files are deleted: settings that describe the old data (appliedHash) reset here. */
  onDeleted?: () => void
  relaunch: () => void
  /** Called first: makes database channels answer database_unavailable. */
  markResetting?: () => void
  /** Called only when the reset is aborted before anything was closed. */
  clearResetting?: () => void
  /** Receives an error code only, never a message or path. */
  log?: (event: string, code: string) => void
}

/**
 * Stops any sync, closes the handles, deletes only the database files, relaunches.
 * Pure: everything is injected. Never touches settings, logs or Claude's folders.
 */
export async function resetDatabase(deps: ResetDeps): Promise<ResetResult> {
  deps.markResetting?.()
  if (deps.runner) {
    await deps.runner.shutdown(5000)
    if (deps.runner.status().state === 'running') {
      deps.clearResetting?.()
      return { ok: false, code: 'sync_still_running' }
    }
  }
  deps.closeHandles()
  try {
    deps.deleteFiles()
  } catch (err) {
    const c = (err as NodeJS.ErrnoException).code
    deps.log?.(
      'reset.delete_failed',
      typeof c === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(c) ? c : 'unknown'
    )
    // Handles stay closed and the resetting mark stays on: restart is required.
    return { ok: false, code: 'delete_failed' }
  }
  deps.onDeleted?.()
  deps.relaunch()
  return { ok: true }
}
