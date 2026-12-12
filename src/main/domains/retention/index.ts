// Session-level retention. Pure Node + better-sqlite3, no electron.
// Deletes only database rows; never touches any file on disk.
import type Database from 'better-sqlite3'
import { pruneUnusedLabels } from '@main/domains/sessions/labels'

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

const EXPIRED = 'COALESCE(ended_at, started_at) < ?'

/** How many sessions a cutoff would delete. Sessions with no timestamps are never counted. */
export function previewRetention(
  db: Database.Database,
  cutoffIso: string
): { sessionsToDelete: number } {
  const row = db
    .prepare<[string], { n: number }>(`SELECT COUNT(*) AS n FROM sessions WHERE ${EXPIRED}`)
    .get(cutoffIso)
  return { sessionsToDelete: row?.n ?? 0 }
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
  const tx = db.transaction((chunk: string[]) => {
    const ph = chunk.map(() => '?').join(',')
    out.fileRowsDeleted += db
      .prepare(`DELETE FROM source_files WHERE session_id IN (${ph})`)
      .run(...chunk).changes
    out.sessionsDeleted += db
      .prepare(`DELETE FROM sessions WHERE session_id IN (${ph})`)
      .run(...chunk).changes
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
  const ids = db
    .prepare<[string], { session_id: string }>(`SELECT session_id FROM sessions WHERE ${EXPIRED}`)
    .all(cutoffIso)
    .map((r) => r.session_id)
  const out = deleteSessions(db, ids, opts.batchSize ?? 500)
  if (out.sessionsDeleted > 0) pruneUnusedLabels(db)
  return out
}
