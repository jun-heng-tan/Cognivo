import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabaseOrRecover } from '../../../src/main/app/boot'
import { resetDatabase } from '../../../src/main/store/reset'
import {
  bootInfoFrom,
  handleRecoveryQuit,
  handleRecoveryReset
} from '../../../src/main/ipc/recovery'
import { deleteDatabaseFiles } from '../../../src/main/store/reset'
import type { ScopedLogger } from '../../../src/main/logging/logger'

let dir: string
const log = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn()
} as unknown as ScopedLogger
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'boot-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('openDatabaseOrRecover', () => {
  it('opens a fresh database', () => {
    const r = openDatabaseOrRecover(join(dir, 'a.db'), log)
    expect(r.kind).toBe('ok')
    if (r.kind === 'ok') {
      expect(r.store.open).toBe(true)
      expect(r.readStore.open).toBe(true)
      r.store.close()
      r.readStore.close()
    }
  })

  it('newer_version when user_version is ahead, with versions, and logs the real error', () => {
    const p = join(dir, 'n.db')
    const d = new Database(p)
    d.pragma('user_version = 9999')
    d.close()
    const r = openDatabaseOrRecover(p, log)
    expect(r).toMatchObject({ kind: 'recovery', code: 'newer_version', userVersion: 9999 })
    expect((r as { appSchemaVersion?: number }).appSchemaVersion).toBeGreaterThan(0)
    expect(log.error).toHaveBeenCalled()
  })

  it('cannot_open when the path is a directory', () => {
    const p = join(dir, 'isdir')
    mkdirSync(p)
    expect(openDatabaseOrRecover(p, log)).toEqual({ kind: 'recovery', code: 'cannot_open' })
  })

  it('cannot_open for a file that is not a database', () => {
    const p = join(dir, 'junk.db')
    writeFileSync(p, 'x'.repeat(4096))
    expect(openDatabaseOrRecover(p, log)).toEqual({ kind: 'recovery', code: 'cannot_open' })
  })

  it('migration_failed with a bad migration, and the file is closed (deletable, no wal left locked)', () => {
    const p = join(dir, 'm.db')
    const r = openDatabaseOrRecover(p, log, [{ version: 1, name: '0000_bad.sql', sql: 'NOT SQL' }])
    expect(r).toEqual({ kind: 'recovery', code: 'migration_failed' })
    // Handle was closed: a fresh exclusive-style open and the real migrations work.
    const again = openDatabaseOrRecover(p, log)
    expect(again.kind).toBe('ok')
    if (again.kind === 'ok') {
      again.store.close()
      again.readStore.close()
    }
  })
})

describe('recovery reset and handlers', () => {
  it('deleteDatabaseFiles keeps settings.json and logs', () => {
    const p = join(dir, 'cognivo.db')
    const r = openDatabaseOrRecover(p, log)
    if (r.kind === 'ok') {
      r.store.close()
      r.readStore.close()
    }
    writeFileSync(join(dir, 'settings.json'), '{}')
    mkdirSync(join(dir, 'logs'))
    writeFileSync(join(dir, 'logs', 'app.log'), 'x')
    deleteDatabaseFiles(p)
    expect(existsSync(p)).toBe(false)
    expect(existsSync(join(dir, 'settings.json'))).toBe(true)
    expect(existsSync(join(dir, 'logs', 'app.log'))).toBe(true)
  })

  it('reset refuses outside recovery, and runs delete then relaunch in recovery', async () => {
    const del = vi.fn()
    const relaunch = vi.fn()
    const reset = (): ReturnType<typeof resetDatabase> =>
      resetDatabase({ closeHandles: () => {}, deleteFiles: del, relaunch })
    expect(await handleRecoveryReset(undefined, reset)).toEqual({ ok: false })
    expect(del).not.toHaveBeenCalled()
    expect(await handleRecoveryReset('migration_failed', reset)).toEqual({ ok: true })
    expect(del).toHaveBeenCalledOnce()
    expect(relaunch).toHaveBeenCalledOnce()
  })

  it('quit only works for newer_version', () => {
    const exit = vi.fn()
    for (const c of [undefined, 'cannot_open', 'migration_failed'] as const) {
      expect(handleRecoveryQuit(c, exit)).toEqual({ ok: false })
    }
    expect(exit).not.toHaveBeenCalled()
    expect(handleRecoveryQuit('newer_version', exit)).toEqual({ ok: true })
    expect(exit).toHaveBeenCalledOnce()
  })

  it('bootInfoFrom sends codes only', () => {
    expect(
      bootInfoFrom({ kind: 'recovery', code: 'newer_version', userVersion: 5, appSchemaVersion: 2 })
    ).toEqual({ state: 'recovery', code: 'newer_version', userVersion: 5, appSchemaVersion: 2 })
    expect(bootInfoFrom({ kind: 'recovery', code: 'cannot_open' })).toEqual({
      state: 'recovery',
      code: 'cannot_open'
    })
  })
})
