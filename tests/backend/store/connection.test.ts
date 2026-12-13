import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getDefaultDbPath, openDrizzle, openStore } from '../../../src/main/store/connection'
import { sessions as sessionsTable } from '../../../src/main/store/schema'
import Database from 'better-sqlite3'
import {
  loadMigrations,
  migrate,
  NewerSchemaError,
  stripForeignKeyPragmas
} from '../../../src/main/store/migrate'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-store-'))
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('store', () => {
  it('opens with WAL and foreign keys and applies bundled migrations', () => {
    const db = openStore(join(dir, 'a.db'))
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    const latest = loadMigrations().at(-1)!.version
    expect(latest).toBeGreaterThanOrEqual(1)
    expect(db.pragma('user_version', { simple: true })).toBe(latest)
    db.close()
  })

  it('has the retention indexes and no foreign key from sessions.source_path', () => {
    const db = openStore(join(dir, 'idx.db'))
    const idx = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as { name: string }[]
    ).map((r) => r.name)
    expect(idx).toContain('source_files_session_id_idx')
    expect(idx).toContain('sessions_ended_at_idx')
    expect(db.pragma('foreign_key_list(sessions)')).toEqual([])
    db.close()
  })

  it('is idempotent when opened twice', () => {
    const p = join(dir, 'b.db')
    openStore(p).close()
    const db = openStore(p)
    expect(db.pragma('user_version', { simple: true })).toBe(loadMigrations().at(-1)!.version)
    db.close()
  })

  it('rolls back a failing migration and keeps the previous version', () => {
    const db = openStore(join(dir, 'c.db'))
    const before = db.pragma('user_version', { simple: true }) as number
    const bad = [
      { version: before + 1, name: 'bad', sql: 'CREATE TABLE t(x); SELECT * FROM missing;' }
    ]
    expect(() => migrate(db, bad)).toThrow()
    expect(db.pragma('user_version', { simple: true })).toBe(before)
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='t'").get()).toBeUndefined()
    db.close()
  })

  describe('newer schema guard', () => {
    const mig = (v: number) => ({ version: v, name: `m${v}`, sql: `CREATE TABLE t${v}(x);` })
    const tables = (db: Database.Database) =>
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all()

    it('throws NewerSchemaError with versions and leaves the DB unmodified', () => {
      const db = new Database(join(dir, 'n.db'))
      db.pragma('user_version = 5')
      const before = tables(db)
      let err: unknown
      try {
        migrate(db, [mig(1), mig(2)])
      } catch (e) {
        err = e
      }
      expect(err).toBeInstanceOf(NewerSchemaError)
      expect((err as NewerSchemaError).userVersion).toBe(5)
      expect((err as NewerSchemaError).appSchemaVersion).toBe(2)
      expect((err as Error).message).not.toContain(dir)
      expect(db.pragma('user_version', { simple: true })).toBe(5)
      expect(tables(db)).toEqual(before)
      db.close()
    })

    it('is a no-op when versions are equal', () => {
      const db = new Database(join(dir, 'e.db'))
      expect(migrate(db, [mig(1), mig(2)])).toBe(2)
      const before = tables(db)
      expect(migrate(db, [mig(1), mig(2)])).toBe(2)
      expect(tables(db)).toEqual(before)
      db.close()
    })

    it('upgrades an older database', () => {
      const db = new Database(join(dir, 'o.db'))
      migrate(db, [mig(1)])
      expect(migrate(db, [mig(1), mig(2)])).toBe(2)
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name='t2'").get()).toBeDefined()
      db.close()
    })

    it('migrates a fresh empty DB, and an empty list at version 0 does not throw', () => {
      const db = new Database(join(dir, 'f.db'))
      expect(migrate(db, [])).toBe(0)
      expect(migrate(db)).toBe(loadMigrations().at(-1)!.version)
      db.close()
    })

    it('openStore throws NewerSchemaError on a higher user_version and the file stays reopenable', () => {
      const p = join(dir, 'h.db')
      const raw = new Database(p)
      raw.pragma(`user_version = ${loadMigrations().at(-1)!.version + 1}`)
      raw.close()
      expect(() => openStore(p)).toThrow(NewerSchemaError)
      const again = new Database(p)
      expect(again.pragma('user_version', { simple: true })).toBe(
        loadMigrations().at(-1)!.version + 1
      )
      again.close()
    })

    it('openStore on a newer database leaves the file byte-identical (no WAL switch, no -wal/-shm)', () => {
      const p = join(dir, 'bytes.db')
      const raw = new Database(p) // rollback-mode journal, as an older tool would leave it
      raw.exec('CREATE TABLE marker(x); INSERT INTO marker VALUES (1);')
      raw.pragma(`user_version = ${loadMigrations().at(-1)!.version + 1}`)
      raw.close()
      const before = readFileSync(p)
      expect(() => openStore(p)).toThrow(NewerSchemaError)
      expect(readFileSync(p).equals(before)).toBe(true)
      expect(readdirSync(dir).filter((f) => f.startsWith('bytes.db'))).toEqual(['bytes.db'])
    })
  })

  it('builds the default path from a userData path', () => {
    expect(getDefaultDbPath('/x/y')).toBe(join('/x/y', 'cognivo.db'))
  })

  const TABLES = [
    'api_messages',
    'compactions',
    'projects',
    'session_labels',
    'session_metrics',
    'session_tags',
    'session_task_types',
    'sessions',
    'source_files',
    'subagent_runs',
    'tags',
    'task_types',
    'tasks',
    'tool_events',
    'turns',
    'usage_rollup'
  ]

  function seed(db: ReturnType<typeof openStore>) {
    db.exec(`INSERT INTO source_files (path, kind, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
      VALUES ('/f', 'session', 1, 1, 1, 'ok', 0, '2026-01-01T00:00:00Z');
      INSERT INTO sessions (session_id, source_path) VALUES ('s1', '/f');`)
  }

  it('creates exactly the expected tables', () => {
    const db = openStore(join(dir, 'd.db'))
    const names = db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
      )
      .all()
      .map((r) => (r as { name: string }).name)
    expect(names).toEqual(TABLES)
    db.close()
  })

  it('enforces foreign keys and cascades deletes', () => {
    const db = openStore(join(dir, 'e.db'))
    const ins = `INSERT INTO api_messages (message_id, session_id, model, occurred_at, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens)
      VALUES ('m1', 'nope', 'x', 't', 0, 0, 0, 0)`
    expect(() => db.exec(ins)).toThrow(/FOREIGN KEY/)
    seed(db)
    db.exec(ins.replace("'nope'", "'s1'"))
    db.exec('DELETE FROM sessions')
    expect(db.prepare('SELECT count(*) c FROM api_messages').get()).toEqual({ c: 0 })
    db.close()
  })

  it('removes user labels with their session and keeps a project in use', () => {
    const db = openStore(join(dir, 'u.db'))
    seed(db)
    db.exec(`INSERT INTO projects (project_id, name) VALUES (1, 'p');
      INSERT INTO tasks (task_id, name) VALUES (1, 't');
      INSERT INTO tags (tag_id, name) VALUES (1, 'g');
      INSERT INTO task_types (task_type_id, name) VALUES (1, 'k');
      INSERT INTO session_labels (session_id, project_id, task_id, rating) VALUES ('s1', 1, 1, 4);
      INSERT INTO session_tags (session_id, tag_id) VALUES ('s1', 1);
      INSERT INTO session_task_types (session_id, task_type_id) VALUES ('s1', 1);`)
    expect(() => db.exec('DELETE FROM projects')).toThrow(/FOREIGN KEY/)
    expect(() => db.exec("INSERT INTO projects (name) VALUES ('P')")).toThrow(/UNIQUE/)
    expect(() => db.exec('UPDATE session_labels SET rating = 0')).toThrow(/CHECK/)
    db.exec('DELETE FROM sessions')
    for (const t of ['session_labels', 'session_tags', 'session_task_types']) {
      expect(db.prepare(`SELECT count(*) c FROM ${t}`).get()).toEqual({ c: 0 })
    }
    db.close()
  })

  it('rejects bad enum and boolean values', () => {
    const db = openStore(join(dir, 'f.db'))
    expect(() =>
      db.exec(
        `INSERT INTO source_files (path, kind, size_bytes, mtime_ms, bytes_read, claude_version, status, error_count, last_error, last_imported_at) VALUES ('/x', 'bogus', 1, 1, 1, NULL, 'ok', 0, NULL, 't')`
      )
    ).toThrow(/CHECK/)
    seed(db)
    expect(() =>
      db.exec(
        `INSERT INTO api_messages (message_id, session_id, occurred_at, cost_status) VALUES ('m', 's1', 't', 'bogus')`
      )
    ).toThrow(/CHECK/)
    expect(() =>
      db.exec(`INSERT INTO session_metrics (session_id, health_group, computed_at)
        VALUES ('s1', 'guess', 't')`)
    ).toThrow(/CHECK/)
    db.close()
  })

  it('accepts NULL in nullable columns and keeps NULL (not 0)', () => {
    const db = openStore(join(dir, 'g.db'))
    seed(db)
    db.exec(`INSERT INTO session_metrics (session_id, total_input_tokens, total_output_tokens, computed_at)
      VALUES ('s1', 0, 0, 't')`)
    const row = db.prepare('SELECT * FROM session_metrics').get() as Record<string, unknown>
    expect(row.total_input_tokens).toBe(0)
    expect(row.error_count).toBeNull()
    expect(row.health_group).toBeNull()
    expect(db.prepare('SELECT measured_api_duration_ms m FROM sessions').get()).toEqual({ m: null })
    db.close()
  })

  it('allows NULL token counts and model on api_messages and session_metrics totals', () => {
    const db = openStore(join(dir, 'n.db'))
    seed(db)
    db.exec(
      `INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES ('mn', 's1', 't')`
    )
    expect(
      db
        .prepare(
          'SELECT model, input_tokens, output_tokens, cache_creation_tokens, cache_read_tokens FROM api_messages'
        )
        .get()
    ).toEqual({
      model: null,
      input_tokens: null,
      output_tokens: null,
      cache_creation_tokens: null,
      cache_read_tokens: null
    })
    db.exec(`INSERT INTO session_metrics (session_id, computed_at) VALUES ('s1', 't')`)
    expect(
      db.prepare('SELECT total_input_tokens a, total_output_tokens b FROM session_metrics').get()
    ).toEqual({ a: null, b: null })
    db.close()
  })

  it('exposes a typed drizzle helper', () => {
    const db = openStore(join(dir, 'h.db'))
    expect(openDrizzle(db).select().from(sessionsTable).all()).toEqual([])
    db.close()
  })

  describe('foreign keys during migrations', () => {
    const SESSION_COLS =
      'session_id, cwd, git_branch, entrypoint, claude_version, title, started_at, ended_at, measured_api_duration_ms, measured_lines_added, measured_lines_removed, source_path'
    // The shape drizzle-kit emits for a table rebuild: the pragmas inside it are no-ops in a transaction.
    const REBUILD_SESSIONS = [
      'PRAGMA foreign_keys=OFF;',
      'CREATE TABLE `__new_sessions` (`session_id` text PRIMARY KEY NOT NULL, `cwd` text, `git_branch` text, `entrypoint` text, `claude_version` text, `title` text, `started_at` text, `ended_at` text, `measured_api_duration_ms` integer, `measured_lines_added` integer, `measured_lines_removed` integer, `source_path` text NOT NULL, `extra` text);',
      `INSERT INTO \`__new_sessions\`(${SESSION_COLS}) SELECT ${SESSION_COLS} FROM \`sessions\`;`,
      'DROP TABLE `sessions`;',
      'ALTER TABLE `__new_sessions` RENAME TO `sessions`;',
      'PRAGMA foreign_keys=ON;'
    ].join('\n--> statement-breakpoint\n')
    const count = (db: Database.Database, table: string) =>
      (db.prepare(`SELECT count(*) c FROM ${table}`).get() as { c: number }).c

    function seedWithLabels(db: Database.Database) {
      seed(db)
      db.exec(`INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES ('m1', 's1', 't');
        INSERT INTO projects (project_id, name) VALUES (1, 'p');
        INSERT INTO tags (tag_id, name) VALUES (1, 'g');
        INSERT INTO session_labels (session_id, project_id, rating, rating_note) VALUES ('s1', 1, 4, 'keep me');
        INSERT INTO session_tags (session_id, tag_id) VALUES ('s1', 1);`)
    }

    it('keeps child rows and user labels through a table rebuild', () => {
      const db = openStore(join(dir, 'rebuild.db'))
      seedWithLabels(db)
      const v = (db.pragma('user_version', { simple: true }) as number) + 1
      expect(
        migrate(db, [...loadMigrations(), { version: v, name: 'rebuild', sql: REBUILD_SESSIONS }])
      ).toBe(v)
      expect(count(db, 'sessions')).toBe(1)
      expect(count(db, 'api_messages')).toBe(1)
      expect(count(db, 'session_tags')).toBe(1)
      expect(db.prepare('SELECT rating, rating_note FROM session_labels').get()).toEqual({
        rating: 4,
        rating_note: 'keep me'
      })
      expect(db.pragma('foreign_key_check')).toEqual([])
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
      db.close()
    })

    it('rolls back and restores foreign keys when a migration leaves orphan rows', () => {
      const db = openStore(join(dir, 'orphan.db'))
      seedWithLabels(db)
      const before = db.pragma('user_version', { simple: true }) as number
      const orphan = {
        version: before + 1,
        name: 'orphan',
        sql: "INSERT INTO api_messages (message_id, session_id, occurred_at) VALUES ('o', 'missing', 't');"
      }
      expect(() => migrate(db, [...loadMigrations(), orphan])).toThrow(/foreign key/i)
      expect(db.pragma('user_version', { simple: true })).toBe(before)
      expect(count(db, 'api_messages')).toBe(1)
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
      db.close()
    })

    it('leaves foreign keys as it found them', () => {
      const db = new Database(join(dir, 'prior.db'))
      db.pragma('foreign_keys = OFF')
      migrate(db, [{ version: 1, name: 'a', sql: 'CREATE TABLE a(x);' }])
      expect(db.pragma('foreign_keys', { simple: true })).toBe(0)
      db.pragma('foreign_keys = ON')
      expect(() =>
        migrate(db, [
          { version: 1, name: 'a', sql: 'CREATE TABLE a(x);' },
          { version: 2, name: 'b', sql: 'SELECT * FROM missing;' }
        ])
      ).toThrow()
      expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
      db.close()
    })

    it('strips only the foreign_keys pragmas from a statement', () => {
      expect(stripForeignKeyPragmas('PRAGMA foreign_keys=OFF;').trim()).toBe('')
      expect(stripForeignKeyPragmas('pragma  Foreign_Keys = on ;').trim()).toBe('')
      expect(
        stripForeignKeyPragmas(
          'PRAGMA foreign_keys=OFF;\nCREATE TABLE t(x);\nPRAGMA user_version=3;'
        ).trim()
      ).toBe('CREATE TABLE t(x);\nPRAGMA user_version=3;')
    })
  })

  it('committed migration matches what drizzle-kit generates from schema.ts', () => {
    const out = join(dir, 'gen')
    const r = spawnSync(process.execPath, [join(process.cwd(), 'scripts/db-generate.mjs'), out], {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
    })
    expect(r.status, r.stderr).toBe(0)
    const committed = join(process.cwd(), 'src/main/store/migrations')
    const sqlFiles = (d: string) => readdirSync(d).filter((f) => f.endsWith('.sql'))
    expect(sqlFiles(committed)).toHaveLength(1)
    expect(sqlFiles(out)).toEqual(sqlFiles(committed))
    const f = sqlFiles(out)[0]
    expect(readFileSync(join(out, f), 'utf8')).toBe(readFileSync(join(committed, f), 'utf8'))
  }, 60000)
})
