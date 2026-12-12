// Stored-data summary: numbers only, read-only queries, no paths or titles.
import type Database from 'better-sqlite3'
import { statSync } from 'node:fs'

export interface StoredDataSummary {
  /** Size on disk of the database file plus its -wal and -shm files (missing files count 0). */
  dbSizeBytes: number
  sessions: number
  /** API messages (api_messages rows): the deduplicated Claude responses, not raw history lines. */
  messages: number
  /** Sessions whose labels the user saved at least once (session_labels.updated_at set). */
  labelledSessions: number
  /** Sessions with any api_messages row whose model has no price (cost_status 'unpriced'). */
  sessionsWithUnpricedUsage: number
  /** Sessions with neither ended_at nor started_at; retention never deletes them. */
  sessionsWithoutActivityTime: number
  /** MIN / MAX of COALESCE(ended_at, started_at), ISO-8601 UTC; null when no session has a time. */
  oldestActivity: string | null
  newestActivity: string | null
}

function fileSize(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}

export function getStoredDataSummary(db: Database.Database, dbPath: string): StoredDataSummary {
  const dbSizeBytes = fileSize(dbPath) + fileSize(`${dbPath}-wal`) + fileSize(`${dbPath}-shm`)
  const s = db
    .prepare(
      `SELECT COUNT(*) AS sessions,
              COALESCE(SUM(CASE WHEN EXISTS (SELECT 1 FROM api_messages a WHERE a.session_id = s.session_id
                AND a.cost_status = 'unpriced')
                THEN 1 ELSE 0 END), 0) AS unpriced,
              COALESCE(SUM(CASE WHEN s.ended_at IS NULL AND s.started_at IS NULL THEN 1 ELSE 0 END), 0) AS noTime,
              MIN(COALESCE(s.ended_at, s.started_at)) AS oldest,
              MAX(COALESCE(s.ended_at, s.started_at)) AS newest
       FROM sessions s`
    )
    .get() as {
    sessions: number
    unpriced: number
    noTime: number
    oldest: string | null
    newest: string | null
  }
  const m = db.prepare('SELECT COUNT(*) AS n FROM api_messages').get() as { n: number }
  // Sessions the user saved labels for at least once (default projects from import do not count).
  const l = db
    .prepare('SELECT COUNT(*) AS n FROM session_labels WHERE updated_at IS NOT NULL')
    .get() as { n: number }
  return {
    dbSizeBytes,
    sessions: s.sessions,
    messages: m.n,
    labelledSessions: l.n,
    sessionsWithUnpricedUsage: s.unpriced,
    sessionsWithoutActivityTime: s.noTime,
    oldestActivity: s.oldest,
    newestActivity: s.newest
  }
}
