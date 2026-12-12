import type Database from 'better-sqlite3'

/** The `user_version` the schema was migrated to, or null when SQLite does not report a number. */
export function readSchemaVersion(db: Database.Database): number | null {
  const v = db.pragma('user_version', { simple: true })
  return typeof v === 'number' ? v : null
}
