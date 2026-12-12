import type Database from 'better-sqlite3'

/**
 * Runs `fn` in one transaction: it commits when `fn` returns and rolls back when it throws.
 * Called inside another transaction, it becomes a savepoint (better-sqlite3), so a caught inner throw
 * rolls back only the inner part.
 */
export function inTransaction<T>(db: Database.Database, fn: () => T): T {
  return db.transaction(fn)()
}

/** Builds a transaction once for callers that run it many times; each call behaves like `inTransaction`. */
export function transactional<A extends unknown[], T>(
  db: Database.Database,
  fn: (...args: A) => T
): (...args: A) => T {
  return db.transaction(fn)
}
