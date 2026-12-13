// Session-level retention. Pure Node + better-sqlite3, no electron.
// Deletes only database rows; never touches any file on disk.
import type Database from 'better-sqlite3'
import { pruneUnusedNames } from '@main/store/repositories/labels'
import { deleteSessions, type RetentionResult } from '@main/store/repositories/session-delete'
import { countExpiredSessions, expiredSessionIds } from '@main/store/repositories/sessions'

/** How many sessions a cutoff would delete. Sessions with no timestamps are never counted. */
export function previewRetention(
  db: Database.Database,
  cutoffIso: string
): { sessionsToDelete: number } {
  return { sessionsToDelete: countExpiredSessions(db, cutoffIso) }
}

/** Deletes every session whose last activity is before the cutoff, then label names no session uses. */
export function applyRetention(
  db: Database.Database,
  cutoffIso: string,
  opts: { batchSize?: number } = {}
): RetentionResult {
  const ids = expiredSessionIds(db, cutoffIso)
  const out = deleteSessions(db, ids, opts.batchSize ?? 500)
  if (out.sessionsDeleted > 0) pruneUnusedNames(db)
  return out
}
