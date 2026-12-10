// SQLite store: opens the database and applies migrations. Main process only; does not import electron.
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import type { ScopedLogger } from '@main/logging/logger'
import { assertNotNewer, getVersion, migrate, NewerSchemaError, type Migration } from './migrate'
import * as schema from './schema'

/** The database file could not be opened or configured (as opposed to a migration failure). */
export class StoreOpenError extends Error {
  constructor(cause: unknown) {
    super('Cannot open database file', { cause })
    this.name = 'StoreOpenError'
  }
}

export function openStore(
  path: string,
  log?: ScopedLogger,
  migrations?: Migration[]
): Database.Database {
  let db: Database.Database
  try {
    db = new Database(path)
  } catch (e) {
    throw new StoreOpenError(e)
  }
  // Read-only check first: journal_mode = WAL rewrites the file header, and an older app must
  // never modify a database written by a newer one.
  try {
    assertNotNewer(db, migrations)
  } catch (e) {
    db.close()
    // Reading the version fails on a file that is not a database: that is an open failure.
    throw e instanceof NewerSchemaError ? e : new StoreOpenError(e)
  }
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    db.pragma('synchronous = NORMAL')
    db.pragma('busy_timeout = 5000')
  } catch (e) {
    db.close()
    throw new StoreOpenError(e)
  }
  try {
    const before = getVersion(db)
    const after = migrate(db, migrations)
    log?.info('store.open', {
      migrations_applied: Math.max(0, after - before),
      user_version: after
    })
  } catch (e) {
    db.close()
    throw e
  }
  return db
}

/** Pass `app.getPath('userData')` from the caller; never accept a path from the renderer. */
export function getDefaultDbPath(userDataPath: string): string {
  return join(userDataPath, 'cognivo.db')
}

/** Typed query builder over an already-open store connection. */
export function openDrizzle(db: Database.Database) {
  return drizzle(db, { schema })
}

/** Separate read-only connection (WAL) for dashboard queries. Call after openStore has migrated. */
export function openReadOnly(path: string): Database.Database {
  const db = new Database(path, { readonly: true })
  db.pragma('busy_timeout = 5000')
  db.pragma('query_only = ON')
  return db
}
