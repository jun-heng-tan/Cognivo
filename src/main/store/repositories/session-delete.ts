import type Database from 'better-sqlite3'
import { transactional } from '../transaction'
import { deleteSessionsById } from './sessions'
import { deleteSourceFilesBySession } from './source-files'

/** Stay well under SQLite's variable limit (999 on old builds). */
const CHUNK = 500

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
