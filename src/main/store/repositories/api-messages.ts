import type Database from 'better-sqlite3'

/** True when any API message is stored. */
export const hasMessages = (db: Database.Database): boolean =>
  db.prepare('SELECT 1 FROM api_messages LIMIT 1').get() !== undefined
