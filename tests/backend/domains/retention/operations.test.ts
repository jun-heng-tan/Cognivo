import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import {
  createSettingsStore,
  type SettingsStore
} from '../../../../src/main/domains/settings/settings-store'
import {
  summarizeStoredData,
  getRetentionSetting,
  previewRetentionChange,
  saveRetentionChange,
  type RetentionDeps
} from '../../../../src/main/domains/retention/operations'

const NOW = Date.parse('2026-06-01T00:00:00.000Z')
const DAY = 86_400_000
const iso = (daysAgo: number): string => new Date(NOW - daysAgo * DAY).toISOString()

let dir: string
let dbPath: string
let db: Database.Database
let settings: SettingsStore
let state: 'idle' | 'running'
let deps: RetentionDeps
const shutdown = vi.fn(async () => {})
const onDataRemoved = vi.fn()

function session(id: string, daysAgo: number): void {
  db.prepare(
    `INSERT INTO sessions (session_id, started_at, ended_at, source_path) VALUES (?, ?, ?, '/secret/p')`
  ).run(id, iso(daysAgo + 1), iso(daysAgo))
}
const count = (): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM sessions').get() as { n: number }).n

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ipc-retention-'))
  dbPath = join(dir, 'c.db')
  db = openStore(dbPath)
  settings = createSettingsStore(join(dir, 'settings.json'))
  state = 'idle'
  shutdown.mockReset()
  onDataRemoved.mockReset()
  shutdown.mockImplementation(async () => {})
  deps = {
    settings,
    runner: { status: () => ({ state }) as never, shutdown },
    readDb: db,
    db,
    now: () => NOW,
    onDataRemoved
  }
  session('old', 100)
  session('mid', 40)
  session('new', 5)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('data:summary', () => {
  it('is allowed when granted or revoked, and refused when never granted', () => {
    expect(summarizeStoredData(settings, db, dbPath)).toEqual({ ok: false, error: 'no_consent' })
    settings.grantConsent()
    const r = summarizeStoredData(settings, db, dbPath)
    expect(r.ok && r.data.sessions).toBe(3)
    settings.revokeConsent()
    const revoked = summarizeStoredData(settings, db, dbPath)
    expect(revoked.ok && revoked.data.sessions).toBe(3)
  })
  it('returns numbers and timestamps only', () => {
    settings.grantConsent()
    const json = JSON.stringify(summarizeStoredData(settings, db, dbPath))
    expect(json).not.toContain('/secret')
    expect(json).not.toContain(dir)
  })
})

describe('retention:get / preview', () => {
  it('get works in every consent state', () => {
    expect(getRetentionSetting(settings)).toEqual({ days: null })
    settings.grantConsent()
    settings.setRetention({ days: 90 })
    settings.revokeConsent()
    expect(getRetentionSetting(settings)).toEqual({ days: 90 })
  })
  it('Forever -> number is shorter and counts expired sessions', () => {
    expect(previewRetentionChange({ days: 30 }, deps)).toEqual({
      ok: true,
      sessionsToDelete: 2,
      direction: 'shorter'
    })
  })
  it('number -> smaller number is shorter; larger and Forever are longer with 0', () => {
    settings.setRetention({ days: 90 })
    expect(previewRetentionChange({ days: 30 }, deps)).toMatchObject({
      sessionsToDelete: 2,
      direction: 'shorter'
    })
    expect(previewRetentionChange({ days: 365 }, deps)).toEqual({
      ok: true,
      sessionsToDelete: 0,
      direction: 'longer'
    })
    expect(previewRetentionChange({ days: null }, deps)).toEqual({
      ok: true,
      sessionsToDelete: 0,
      direction: 'longer'
    })
  })
  it('same period and Forever -> Forever are same', () => {
    expect(previewRetentionChange({ days: null }, deps)).toMatchObject({ direction: 'same' })
    settings.setRetention({ days: 30 })
    expect(previewRetentionChange({ days: 30 }, deps)).toMatchObject({
      sessionsToDelete: 0,
      direction: 'same'
    })
  })
  it('works when consent is revoked', () => {
    settings.grantConsent()
    settings.revokeConsent()
    expect(previewRetentionChange({ days: 30 }, deps).ok).toBe(true)
  })
  it('rejects invalid days', () => {
    for (const bad of [0, -1, 1.5, NaN, Infinity, 36501, '30', undefined, {}, null as never]) {
      const input = bad === null ? null : { days: bad }
      expect(previewRetentionChange(input, deps)).toEqual({ ok: false, code: 'invalid_days' })
    }
    expect(previewRetentionChange({ days: 36500 }, deps).ok).toBe(true)
  })
})

describe('retention:save', () => {
  it('shorter with sessions to delete needs DELETE and changes nothing without it', async () => {
    for (const confirm of [undefined, 'delete', 'yes']) {
      expect(await saveRetentionChange({ days: 30, confirm }, deps)).toEqual({
        ok: false,
        code: 'confirmation_required'
      })
    }
    expect(count()).toBe(3)
    expect(settings.getRetention().days).toBeNull()
    expect(shutdown).not.toHaveBeenCalled()
  })
  it('with DELETE removes exactly the expired sessions and persists', async () => {
    expect(await saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps)).toEqual({
      ok: true,
      sessionsDeleted: 2,
      direction: 'shorter'
    })
    expect(db.prepare('SELECT session_id FROM sessions').all()).toEqual([{ session_id: 'new' }])
    expect(settings.getRetention().days).toBe(30)
    expect(shutdown).toHaveBeenCalled()
  })
  it('shorter with nothing to delete needs no confirmation', async () => {
    expect(await saveRetentionChange({ days: 1000 }, deps)).toMatchObject({ ok: true })
    expect(await saveRetentionChange({ days: 500 }, deps)).toEqual({
      ok: true,
      sessionsDeleted: 0,
      direction: 'shorter'
    })
    expect(settings.getRetention().days).toBe(500)
  })
  it('longer deletes nothing and persists', async () => {
    settings.setRetention({ days: 30 })
    expect(await saveRetentionChange({ days: null }, deps)).toEqual({
      ok: true,
      sessionsDeleted: 0,
      direction: 'longer'
    })
    expect(count()).toBe(3)
    expect(settings.getRetention().days).toBeNull()
  })
  it('longer raises the sync prompt only when sources exist', async () => {
    settings.setRetention({ days: 30 })
    await saveRetentionChange({ days: 90 }, deps)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)

    settings.setSources([{ id: 'a', path: '/x/.claude', lastSyncedAt: null }])
    await saveRetentionChange({ days: null }, deps)
    expect(settings.getSourcesChangedSinceSync()).toBe(true)
  })
  it('shorter and same never raise the sync prompt', async () => {
    settings.setSources([{ id: 'a', path: '/x/.claude', lastSyncedAt: null }])
    await saveRetentionChange({ days: 500 }, deps)
    await saveRetentionChange({ days: 500 }, deps)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)
  })
  it('refused saves leave the sync prompt alone', async () => {
    settings.setSources([{ id: 'a', path: '/x/.claude', lastSyncedAt: null }])
    settings.setRetention({ days: 30 })
    await saveRetentionChange({ days: 'bad' }, deps)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)
  })
  it('drops held transcript text after every settled save, refused or not', async () => {
    await saveRetentionChange({ days: 'bad' }, deps)
    expect(onDataRemoved).toHaveBeenCalledTimes(1)
    await saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps)
    expect(onDataRemoved).toHaveBeenCalledTimes(2)
  })
  it('does not drop it when the save throws', async () => {
    shutdown.mockRejectedValueOnce(new Error('boom'))
    await expect(saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps)).rejects.toThrow('boom')
    expect(onDataRemoved).not.toHaveBeenCalled()
  })
  it('same is a no-op', async () => {
    expect(await saveRetentionChange({ days: null }, deps)).toEqual({
      ok: true,
      sessionsDeleted: 0,
      direction: 'same'
    })
    expect(shutdown).not.toHaveBeenCalled()
  })
  it('deletes immediately when consent is revoked', async () => {
    settings.grantConsent()
    settings.revokeConsent()
    const r = await saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps)
    expect(r).toMatchObject({ ok: true, sessionsDeleted: 2 })
    expect(count()).toBe(1)
  })
  it('shuts a running sync down before deleting', async () => {
    state = 'running'
    shutdown.mockImplementation(async () => {
      expect(count()).toBe(3) // nothing deleted yet
      state = 'idle'
    })
    const r = await saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps)
    expect(r).toMatchObject({ ok: true, sessionsDeleted: 2 })
  })
  it('returns sync_running and changes nothing if a sync restarted', async () => {
    shutdown.mockImplementation(async () => {
      state = 'running'
    })
    expect(await saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps)).toEqual({
      ok: false,
      code: 'sync_running'
    })
    expect(count()).toBe(3)
    expect(settings.getRetention().days).toBeNull()
  })
  it('rejects invalid input and maps RangeError', async () => {
    for (const bad of [0, -5, 2.5, 'x', 99999, undefined]) {
      expect(await saveRetentionChange({ days: bad, confirm: 'DELETE' }, deps)).toEqual({
        ok: false,
        code: 'invalid_days'
      })
    }
    expect(await saveRetentionChange(null, deps)).toEqual({ ok: false, code: 'invalid_days' })
    vi.spyOn(settings, 'setRetention').mockImplementation(() => {
      throw new RangeError('invalid_retention_days')
    })
    expect(await saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps)).toEqual({
      ok: false,
      code: 'invalid_days'
    })
    expect(count()).toBe(3)
  })
  it('never returns paths or titles', async () => {
    const r = JSON.stringify(await saveRetentionChange({ days: 30, confirm: 'DELETE' }, deps))
    expect(r).not.toContain('/secret')
  })
})
