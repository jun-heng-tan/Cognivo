/// <reference types="vite/client" />
// Versioned migration runner. Version lives in PRAGMA user_version. Forward-only; each migration runs in a transaction.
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

/** Applies pending migrations in order. Returns the resulting version. Safe to call repeatedly. */
export function migrate(db: Database.Database, migrations: Migration[] = loadMigrations()): number {
  assertNotNewer(db, migrations)
  for (const m of migrations) {
    if (m.version <= getVersion(db)) continue
    db.transaction(() => {
      for (const stmt of m.sql.split(BREAKPOINT)) if (stmt.trim()) db.exec(stmt)
      db.pragma(`user_version = ${m.version}`)
    })()
  }
  return getVersion(db)
}
