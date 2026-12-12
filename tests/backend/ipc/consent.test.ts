import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  handleAppQuit,
  handleConsentGet,
  handleConsentGrant,
  handleConsentRevoke
} from '../../../src/main/ipc/consent'
import { handleDiagnosticsInfo, handleDiagnosticsReveal } from '../../../src/main/ipc/diagnostics'
import { handleImportStatus } from '../../../src/main/ipc/import'
import type { ImportRunner } from '../../../src/main/worker/runner'
import { openStore } from '../../../src/main/store/connection'
import {
  createSettingsStore,
  type SettingsStore
} from '../../../src/main/domains/settings/settings-store'

let dir: string
let settings: SettingsStore
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'consent-'))
  settings = createSettingsStore(join(dir, 'settings.json'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('app:quit', () => {
  it('quits only while consent has never been given', () => {
    const quit = vi.fn()
    expect(handleAppQuit(settings, quit)).toEqual({ ok: true })
    expect(quit).toHaveBeenCalledTimes(1)
    handleConsentGrant(settings)
    handleConsentRevoke(settings, { cancel: vi.fn() })
    expect(handleAppQuit(settings, quit)).toEqual({ ok: false })
    expect(quit).toHaveBeenCalledTimes(1)
  })
})

describe('consent handlers', () => {
  it('starts not granted', () => {
    expect(handleConsentGet(settings).status).toBe('not_granted')
  })
  it('grant then get then revoke', () => {
    const g = handleConsentGrant(settings)
    expect(g.status).toBe('granted')
    expect(g.grantedAt).not.toBeNull()
    expect(handleConsentGet(settings)).toEqual(g)
    const r = handleConsentRevoke(settings, { cancel: () => {} })
    expect(r.status).toBe('revoked')
    expect(r.grantedAt).toBeNull()
  })
})

const fakeRunner = () => {
  const r = {
    start: vi.fn(() => ({ started: true })),
    cancel: vi.fn(),
    status: vi.fn(() => ({
      state: 'idle' as const,
      progress: null,
      summary: null,
      error: null,
      lastSyncedAt: null
    }))
  }
  return r as typeof r & ImportRunner
}

describe('consent and sync wiring', () => {
  it('grant does not start a runner (D3)', () => {
    const runner = fakeRunner()
    handleConsentGrant(settings)
    expect(runner.start).not.toHaveBeenCalled()
  })
  it('first grant leaves the sync prompt flag alone', () => {
    handleConsentGrant(settings)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)
  })
  it('re-grant after revoke flags the prompt only when sources exist', () => {
    handleConsentGrant(settings)
    handleConsentRevoke(settings, fakeRunner())
    handleConsentGrant(settings)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)
    handleConsentRevoke(settings, fakeRunner())
    settings.setSources([{ id: 'a', path: '/x', lastSyncedAt: null }])
    handleConsentGrant(settings)
    expect(settings.getSourcesChangedSinceSync()).toBe(true)
  })
  it('revoke cancels a running runner, sets revoked and deletes nothing', () => {
    handleConsentGrant(settings)
    const runner = fakeRunner()
    settings.setSources([{ id: 'a', path: '/x', lastSyncedAt: null }])
    const state = handleConsentRevoke(settings, runner)
    expect(runner.cancel).toHaveBeenCalledTimes(1)
    expect(state.status).toBe('revoked')
    expect(settings.getSources()).toHaveLength(1)
  })
  it('import:status includes sourcesChangedSinceSync from settings', () => {
    const runner = fakeRunner()
    expect(handleImportStatus(runner, settings).sourcesChangedSinceSync).toBe(false)
    settings.setSourcesChangedSinceSync(true)
    expect(handleImportStatus(runner, settings).sourcesChangedSinceSync).toBe(true)
  })
})

describe('diagnostics', () => {
  it('reports folder, version and PRAGMA user_version; null without a db', () => {
    const db = openStore(join(dir, 'd.db'))
    try {
      db.pragma('user_version = 7')
      expect(handleDiagnosticsInfo({ logFolder: '/l', appVersion: '1.2.3', readDb: db })).toEqual({
        logFolder: '/l',
        appVersion: '1.2.3',
        dbSchemaVersion: 7
      })
    } finally {
      db.close()
    }
    expect(handleDiagnosticsInfo({ logFolder: '/l', appVersion: '1', readDb: null })).toEqual({
      logFolder: '/l',
      appVersion: '1',
      dbSchemaVersion: null
    })
  })
  it('reveal opens the main-resolved folder and takes no renderer input', async () => {
    const open = vi.fn(async () => '')
    expect(handleDiagnosticsReveal.length).toBe(2) // (logFolder, openPath): no request arg
    await handleDiagnosticsReveal('/logs', open)
    expect(open).toHaveBeenCalledWith('/logs')
  })
})
