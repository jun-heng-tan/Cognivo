import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleDatabaseDelete } from '../../../src/main/ipc/database'
import { withDb } from '../../../src/main/ipc/guard'
import { importHistory } from '../../../src/main/domains/importer'
import { createSettingsStore } from '../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../src/main/store/connection'
import { deleteDatabaseFiles, resetDatabase, type ResetDeps } from '../../../src/main/store/reset'

function fakes(state: { value: string } = { value: 'idle' }) {
  const calls: string[] = []
  const deps = {
    runner: {
      shutdown: vi.fn(async () => {
        await Promise.resolve()
        calls.push('shutdown')
      }),
      status: () => ({ state: state.value })
    },
    markResetting: () => calls.push('mark'),
    clearResetting: () => calls.push('clear'),
    closeHandles: () => calls.push('close'),
    deleteFiles: () => calls.push('delete'),
    relaunch: () => calls.push('relaunch'),
    log: vi.fn()
  }
  return { calls, deps }
}

describe('resetDatabase order', () => {
  it('marks, shuts down, closes, deletes, relaunches in that order', async () => {
    const { calls, deps } = fakes()
    expect(await resetDatabase(deps)).toEqual({ ok: true })
    expect(calls).toEqual(['mark', 'shutdown', 'close', 'delete', 'relaunch'])
    expect(deps.runner.shutdown).toHaveBeenCalledWith(5000)
  })

  it('calls onDeleted after the files are deleted and before relaunch', async () => {
    const { calls, deps } = fakes()
    const d: ResetDeps = deps
    d.onDeleted = () => calls.push('onDeleted')
    await resetDatabase(d)
    expect(calls).toEqual(['mark', 'shutdown', 'close', 'delete', 'onDeleted', 'relaunch'])
  })

  it('does not call onDeleted when the delete fails', async () => {
    const { deps } = fakes()
    const onDeleted = vi.fn()
    const d: ResetDeps = {
      ...deps,
      onDeleted,
      deleteFiles: () => {
        throw new Error('x')
      }
    }
    await resetDatabase(d)
    expect(onDeleted).not.toHaveBeenCalled()
  })

  it('aborts with nothing closed or deleted when a sync is still running', async () => {
    const { calls, deps } = fakes({ value: 'running' })
    expect(await resetDatabase(deps)).toEqual({ ok: false, code: 'sync_still_running' })
    expect(calls).toEqual(['mark', 'shutdown', 'clear'])
  })

  it('on delete failure: no relaunch, mark left on, code-only log', async () => {
    const { calls, deps } = fakes()
    deps.deleteFiles = () => {
      calls.push('delete')
      throw Object.assign(new Error('EBUSY: /secret/path'), { code: 'EBUSY' })
    }
    expect(await resetDatabase(deps)).toEqual({ ok: false, code: 'delete_failed' })
    expect(calls).toEqual(['mark', 'shutdown', 'close', 'delete'])
    expect(deps.log).toHaveBeenCalledWith('reset.delete_failed', 'EBUSY')
  })

  it('works without a runner (recovery)', async () => {
    const calls: string[] = []
    const r = await resetDatabase({
      closeHandles: () => calls.push('close'),
      deleteFiles: () => calls.push('delete'),
      relaunch: () => calls.push('relaunch')
    })
    expect(r).toEqual({ ok: true })
    expect(calls).toEqual(['close', 'delete', 'relaunch'])
  })
})

describe('resetDatabase with real files', () => {
  let dir: string
  let claude: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cognivo-dbdel-'))
    claude = join(dir, 'claude', 'projects', 'p1')
    mkdirSync(claude, { recursive: true })
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('deletes only db files; settings, logs, Claude files and retention survive', async () => {
    const dbPath = join(dir, 'cognivo.db')
    const settingsPath = join(dir, 'settings.json')
    const settings = createSettingsStore(settingsPath)
    settings.grantConsent()
    settings.setSources([{ id: 'a', path: join(dir, 'claude'), lastSyncedAt: null }])
    settings.setRetention({ days: 30 })
    const before = readFileSync(settingsPath, 'utf8')
    mkdirSync(join(dir, 'logs'))
    writeFileSync(join(dir, 'logs', 'x.log'), 'log')
    const oldFile = join(claude, 'old-session.jsonl')
    writeFileSync(oldFile, '{}\n')
    const oldTime = new Date(Date.now() - 100 * 86_400_000)
    utimesSync(oldFile, oldTime, oldTime)

    let db: Database.Database | undefined = openStore(dbPath)
    db.exec('CREATE TABLE IF NOT EXISTS probe(x); INSERT INTO probe VALUES (1);')
    db.exec(`INSERT INTO sessions (session_id, source_path) VALUES ('s', '/p');
      INSERT INTO projects (project_id, name) VALUES (1, 'client-x');
      INSERT INTO tags (tag_id, name, kept) VALUES (1, 'auth', 0), (2, 'added', 1);
      INSERT INTO task_types (task_type_id, name) VALUES (1, 'Bug fix');
      INSERT INTO session_labels (session_id, project_id, rating, rating_note) VALUES ('s', 1, 4, 'n');
      INSERT INTO session_tags VALUES ('s', 1);
      INSERT INTO session_task_types VALUES ('s', 1);`)
    expect(existsSync(dbPath + '-wal')).toBe(true)
    const relaunch = vi.fn()
    const r = await resetDatabase({
      closeHandles: () => {
        db?.close()
        db = undefined
      },
      deleteFiles: () => deleteDatabaseFiles(dbPath),
      relaunch
    })
    expect(r).toEqual({ ok: true })
    expect(relaunch).toHaveBeenCalledOnce()
    for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) expect(existsSync(f)).toBe(false)
    expect(readFileSync(join(dir, 'logs', 'x.log'), 'utf8')).toBe('log')
    expect(readFileSync(oldFile, 'utf8')).toBe('{}\n')

    expect(readFileSync(settingsPath, 'utf8')).toBe(before)
    const again = createSettingsStore(settingsPath)
    expect(again.getConsentState().status).toBe('granted')
    expect(again.getSources().map((s) => s.path)).toEqual([join(dir, 'claude')])
    expect(again.getRetention().days).toBe(30)

    // The cutoff still applies to a fresh database: the old-mtime file is excluded.
    const fresh = openStore(dbPath)
    // User labels and notes are gone with the database; nothing is seeded back.
    for (const t of ['session_labels', 'projects', 'tasks', 'tags', 'task_types']) {
      expect(fresh.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get()).toEqual({ n: 0 })
    }
    const s = importHistory(fresh, {
      sources: [join(dir, 'claude', 'projects')],
      retentionDays: again.getRetention().days
    })
    fresh.close()
    expect(s.filesExcluded).toBe(1)
    expect(s.filesImported).toBe(0)
  })
})

describe('withDb', () => {
  it('rejects while resetting without calling the handler, passes otherwise', () => {
    const handler = vi.fn((n: number) => n + 1)
    let resetting = false
    const guarded = withDb(() => resetting, handler)
    expect(guarded(1)).toBe(2)
    resetting = true
    expect(() => guarded(1)).toThrow('database_unavailable')
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('rejects an async handler invocation as a rejected promise when wrapped in async', async () => {
    const guarded = withDb(
      () => true,
      async () => 1
    )
    await expect((async () => guarded())()).rejects.toThrow('database_unavailable')
  })
})

describe('database:delete handler', () => {
  it.each(['delete', ' DELETE', 'DELETE ', '', 5, null])('refuses confirm %j', async (confirm) => {
    const reset = vi.fn(async () => ({ ok: true as const }))
    expect(await handleDatabaseDelete({ confirm }, reset)).toEqual({
      ok: false,
      code: 'confirmation_required'
    })
    expect(reset).not.toHaveBeenCalled()
  })

  it('refuses missing confirm and non-object input', async () => {
    const reset = vi.fn(async () => ({ ok: true as const }))
    for (const input of [{}, undefined, null, 'DELETE']) {
      expect(await handleDatabaseDelete(input, reset)).toEqual({
        ok: false,
        code: 'confirmation_required'
      })
    }
    expect(reset).not.toHaveBeenCalled()
  })

  it.each(['not_granted', 'granted', 'revoked', 'outdated'])(
    'runs in consent state %s (handler takes no consent input)',
    async () => {
      const reset = vi.fn(async () => ({ ok: true as const }))
      expect(await handleDatabaseDelete({ confirm: 'DELETE' }, reset)).toEqual({ ok: true })
      expect(reset).toHaveBeenCalledOnce()
    }
  )

  it('passes through reset failure codes', async () => {
    expect(
      await handleDatabaseDelete({ confirm: 'DELETE' }, async () => ({
        ok: false,
        code: 'delete_failed'
      }))
    ).toEqual({ ok: false, code: 'delete_failed' })
  })
})
