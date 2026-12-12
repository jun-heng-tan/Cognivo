import type Database from 'better-sqlite3'

/** The stored history file paths of a session's subagents. */
export const subagentSourcePaths = (db: Database.Database, sessionId: string): string[] =>
  (
    db
      .prepare("SELECT path FROM source_files WHERE session_id = ? AND kind = 'subagent'")
      .all(sessionId) as { path: string }[]
  ).map((r) => r.path)

/** Deletes the source_files rows of the given sessions; returns how many were removed. */
export const deleteSourceFilesBySession = (db: Database.Database, sessionIds: string[]): number =>
  db
    .prepare(
      `DELETE FROM source_files WHERE session_id IN (${sessionIds.map(() => '?').join(',')})`
    )
    .run(...sessionIds).changes
