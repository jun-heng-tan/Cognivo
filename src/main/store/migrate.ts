/// <reference types="vite/client" />
// Versioned migration runner. Version lives in PRAGMA user_version. Forward-only; each migration runs in a transaction
// with foreign keys off (so table rebuilds cannot cascade-delete) and a foreign_key_check before commit.
import type Database from 'better-sqlite3'

export interface Migration {
  version: number
  name: string
  sql: string
}

// Bundled by Vite so the .sql files ship inside the build output.
const files = import.meta.glob('./migrations/*.sql', {
  query: '?raw',
  import: 'default',
  eager: true
}) as Record<string, string>

// drizzle-kit separates statements with this marker (SQL generated from schema.ts; see scripts/db-generate.mjs).
const BREAKPOINT = '--> statement-breakpoint'

export function loadMigrations(source: Record<string, string> = files): Migration[] {
  return (
    Object.entries(source)
      .map(([path, sql]) => {
        const name = path.split('/').pop() ?? path
        const m = /^(\d+)_.*\.sql$/.exec(name)
        if (!m) throw new Error(`Invalid migration file name: ${name}`)
        return { order: Number(m[1]), name, sql }
      })
      .sort((a, b) => a.order - b.order)
      // drizzle-kit numbers from 0000; user_version is the 1-based position.
      .map(({ name, sql }, i) => ({ version: i + 1, name, sql }))
  )
}

/** The database was written by a newer app version than this build understands. Message carries no paths. */
export class NewerSchemaError extends Error {
  readonly userVersion: number
  readonly appSchemaVersion: number
  constructor(userVersion: number, appSchemaVersion: number) {
    super(
      `Database schema version ${userVersion} is newer than this app supports (${appSchemaVersion}).`
    )
    this.name = 'NewerSchemaError'
    this.userVersion = userVersion
    this.appSchemaVersion = appSchemaVersion
  }
}

export function getVersion(db: Database.Database): number {
  return db.pragma('user_version', { simple: true }) as number
}

/** Throws NewerSchemaError when the file was written by a newer app. Only reads; safe before any pragma. */
export function assertNotNewer(
  db: Database.Database,
  migrations: Migration[] = loadMigrations()
): void {
  const appSchemaVersion = migrations.reduce((max, m) => Math.max(max, m.version), 0)
  const userVersion = getVersion(db)
  if (userVersion > appSchemaVersion) throw new NewerSchemaError(userVersion, appSchemaVersion)
}

/**
 * Removes the `PRAGMA foreign_keys` lines drizzle-kit wraps around a table rebuild. Inside a transaction
 * SQLite ignores them, so `migrate` switches foreign keys off and on itself, outside the transaction.
 */
export function stripForeignKeyPragmas(sql: string): string {
  return sql.replace(/^[ \t]*PRAGMA\s+foreign_keys\s*=\s*\w+\s*;?[ \t]*$/gim, '')
}

/**
 * Applies pending migrations in order. Returns the resulting version. Safe to call repeatedly.
 *
 * Foreign keys are off while a migration runs, so a table rebuild (drop and rename) cannot fire ON DELETE
 * CASCADE on child rows. Before committing, `foreign_key_check` must find no violations. The previous
 * setting is restored afterwards, whether the migration succeeded or not.
 */
export function migrate(db: Database.Database, migrations: Migration[] = loadMigrations()): number {
  assertNotNewer(db, migrations)
  for (const m of migrations) {
    if (m.version <= getVersion(db)) continue
    const foreignKeys = db.pragma('foreign_keys', { simple: true }) as number
    // Outside the transaction: SQLite ignores this pragma once one is open.
    db.pragma('foreign_keys = OFF')
    try {
      db.transaction(() => {
        for (const stmt of m.sql.split(BREAKPOINT)) {
          const sql = stripForeignKeyPragmas(stmt)
          if (sql.trim()) db.exec(sql)
        }
        const broken = db.pragma('foreign_key_check') as { table: string }[]
        if (broken.length > 0) {
          const tables = [...new Set(broken.map((r) => r.table))].join(', ')
          throw new Error(
            `Migration ${m.name} left ${broken.length} foreign key violation(s) in: ${tables}`
          )
        }
        db.pragma(`user_version = ${m.version}`)
      })()
    } finally {
      db.pragma(`foreign_keys = ${foreignKeys ? 'ON' : 'OFF'}`)
    }
  }
  return getVersion(db)
}
