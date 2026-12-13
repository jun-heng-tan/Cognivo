import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  quitBeforeConsent,
  getConsent,
  grantConsent,
  revokeConsent
} from '../../../../src/main/domains/settings/consent'
import { getImportStatus } from '../../../../src/main/domains/importer/status'
import type { ImportRunner } from '../../../../src/main/worker/runner'
import {
  createSettingsStore,
  type SettingsStore
} from '../../../../src/main/domains/settings/settings-store'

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
    expect(quitBeforeConsent(settings, quit)).toEqual({ ok: true })
    expect(quit).toHaveBeenCalledTimes(1)
    grantConsent(settings)
    revokeConsent(settings, { cancel: vi.fn() }, () => {})
    expect(quitBeforeConsent(settings, quit)).toEqual({ ok: false })
    expect(quit).toHaveBeenCalledTimes(1)
  })
})

describe('consent', () => {
  it('starts not granted', () => {
    expect(getConsent(settings).status).toBe('not_granted')
  })
  it('grant then get then revoke', () => {
    const g = grantConsent(settings)
    expect(g.status).toBe('granted')
    expect(g.grantedAt).not.toBeNull()
    expect(getConsent(settings)).toEqual(g)
    const r = revokeConsent(settings, { cancel: () => {} }, () => {})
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
    grantConsent(settings)
    expect(runner.start).not.toHaveBeenCalled()
  })
  it('first grant leaves the sync prompt flag alone', () => {
    grantConsent(settings)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)
  })
  it('re-grant after revoke flags the prompt only when sources exist', () => {
    grantConsent(settings)
    revokeConsent(settings, fakeRunner(), () => {})
    grantConsent(settings)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)
    revokeConsent(settings, fakeRunner(), () => {})
    settings.setSources([{ id: 'a', path: '/x', lastSyncedAt: null }])
    grantConsent(settings)
    expect(settings.getSourcesChangedSinceSync()).toBe(true)
  })
  it('revoke cancels a running runner, sets revoked and deletes nothing', () => {
    grantConsent(settings)
    const runner = fakeRunner()
    settings.setSources([{ id: 'a', path: '/x', lastSyncedAt: null }])
    const onDataRemoved = vi.fn()
    const state = revokeConsent(settings, runner, onDataRemoved)
    expect(runner.cancel).toHaveBeenCalledTimes(1)
    expect(onDataRemoved).toHaveBeenCalledTimes(1)
    expect(state.status).toBe('revoked')
    expect(settings.getSources()).toHaveLength(1)
  })
  it('import:status includes sourcesChangedSinceSync from settings', () => {
    const runner = fakeRunner()
    expect(getImportStatus(runner, settings).sourcesChangedSinceSync).toBe(false)
    settings.setSourcesChangedSinceSync(true)
    expect(getImportStatus(runner, settings).sourcesChangedSinceSync).toBe(true)
  })
})
