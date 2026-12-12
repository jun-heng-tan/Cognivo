// Session-level retention. Pure Node + better-sqlite3, no electron.
// Deletes only database rows; never touches any file on disk.
import type Database from 'better-sqlite3'
import { pruneUnusedLabels } from '@main/domains/sessions/labels'
import {
  countExpiredSessions,
  deleteSessionsById,
  expiredSessionIds
} from '@main/store/repositories/sessions'
import { deleteSourceFilesBySession } from '@main/store/repositories/source-files'
import { transactional } from '@main/store/transaction'

const DAY_MS = 86_400_000
/** Stay well under SQLite's variable limit (999 on old builds). */
const CHUNK = 500

export interface Cutoff {
  ms: number
  iso: string
}

/** Cutoff for a retention period; null for Forever. */
export function cutoffFor(days: number | null, now: number | Date = Date.now()): Cutoff | null {
  if (days === null || !Number.isFinite(days) || days <= 0) return null
  const t = now instanceof Date ? now.getTime() : now
  const ms = t - days * DAY_MS
  return { ms, iso: new Date(ms).toISOString() }
}

/** How many sessions a cutoff would delete. Sessions with no timestamps are never counted. */
export function previewRetention(
  db: Database.Database,
  cutoffIso: string
): { sessionsToDelete: number } {
  return { sessionsToDelete: countExpiredSessions(db, cutoffIso) }
}

export interface RetentionResult {
  sessionsDeleted: number
  fileRowsDeleted: number
}

/** Deletes the given sessions and their source_files rows, in chunks, one transaction per chunk. */
export function deleteSessions(
  db: Database.Database,
  ids: string[],
  batchSize = 500
): RetentionResult {
  const size = Math.max(1, Math.min(batchSize, CHUNK))
  const out: RetentionResult = { sessionsDeleted: 0, fileRowsDeleted: 0 }
  const tx = transactional(db, (chunk: string[]) => {
    out.fileRowsDeleted += deleteSourceFilesBySession(db, chunk)
    out.sessionsDeleted += deleteSessionsById(db, chunk)
  })
  for (let i = 0; i < ids.length; i += size) tx(ids.slice(i, i + size))
  return out
}

/** Deletes every session whose last activity is before the cutoff, then label names no session uses. */
export function applyRetention(
  db: Database.Database,
  cutoffIso: string,
  opts: { batchSize?: number } = {}
): RetentionResult {
  const ids = expiredSessionIds(db, cutoffIso)
  const out = deleteSessions(db, ids, opts.batchSize ?? 500)
  if (out.sessionsDeleted > 0) pruneUnusedLabels(db)
  return out
}
