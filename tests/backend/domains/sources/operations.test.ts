import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addSource,
  browseForSource,
  completeSourceSetup,
  getDefaultSource,
  listSources,
  removeSource,
  type SourcesDeps
} from '../../../../src/main/domains/sources/operations'
import {
  createSettingsStore,
  type SettingsStore
} from '../../../../src/main/domains/settings/settings-store'

let dir: string
let settings: SettingsStore
let deps: SourcesDeps
let dialogResult: string | null
const start = vi.fn(() => ({ started: true }))
const runner = { start }

function makeHistory(name: string): string {
  const p = join(dir, name)
  mkdirSync(join(p, 'projects', 'a'), { recursive: true })
  writeFileSync(join(p, 'projects', 'a', 's.jsonl'), '')
  return p
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ipc-sources-'))
  settings = createSettingsStore(join(dir, 'settings.json'))
  dialogResult = null
  start.mockClear()
  let n = 0
  deps = {
    settings,
    homedir: dir,
    env: {},
    showFolderDialog: async () => dialogResult,
    newId: () => `id-${++n}`
  }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('sources:default / browse', () => {
  it('default honours CLAUDE_CONFIG_DIR, else home/.claude', () => {
    expect(getDefaultSource(deps).path).toBe(join(dir, '.claude'))
    expect(getDefaultSource({ ...deps, env: { CLAUDE_CONFIG_DIR: '/x/y' } }).path).toBe('/x/y')
  })
  it('browse returns the picked path, null on cancel', async () => {
    dialogResult = '/picked'
    expect(await browseForSource(deps)).toEqual({ path: '/picked' })
    dialogResult = null
    expect(await browseForSource(deps)).toEqual({ path: null })
  })
})

describe('sources:list', () => {
  it('refuses without consent in every non-granted state', () => {
    expect(listSources(deps)).toEqual({ ok: false, error: 'no_consent' })
    settings.grantConsent()
    settings.revokeConsent()
    expect(listSources(deps)).toEqual({ ok: false, error: 'no_consent' })
  })
  it('returns the status recorded at confirm and does not scan again', () => {
    settings.grantConsent()
    const path = makeHistory('h')
    settings.setSources([
      { id: 'a', path, lastSyncedAt: null, status: 'not_found', sessionFiles: 0 },
      {
        id: 'b',
        path: join(dir, 'missing'),
        lastSyncedAt: '2026-01-01T00:00:00.000Z',
        status: 'found',
        sessionFiles: 7
      }
    ])
    expect(listSources(deps)).toEqual({
      ok: true,
      sources: [
        { id: 'a', path, status: 'not_found', sessionFiles: 0, lastSyncedAt: null },
        {
          id: 'b',
          path: join(dir, 'missing'),
          status: 'found',
          sessionFiles: 7,
          lastSyncedAt: '2026-01-01T00:00:00.000Z'
        }
      ]
    })
  })
  it('scans a source saved before status existed once, then keeps the result', () => {
    settings.grantConsent()
    const path = makeHistory('h')
    settings.setSources([{ id: 'a', path, lastSyncedAt: null }])
    expect(listSources(deps)).toMatchObject({
      sources: [{ status: 'found', sessionFiles: 1 }]
    })
    expect(settings.getSources()[0]).toMatchObject({ status: 'found', sessionFiles: 1 })
    writeFileSync(join(path, 'projects', 'a', 'more.jsonl'), '')
    expect(listSources(deps)).toMatchObject({ sources: [{ sessionFiles: 1 }] })
  })
})

describe('sources:add / remove', () => {
  it('adds, flags changed, never starts a sync', () => {
    const r = addSource({ path: makeHistory('h') }, deps)
    expect(r.ok).toBe(true)
    expect(settings.getSources()).toHaveLength(1)
    expect(settings.getSources()[0]).toMatchObject({ status: 'found', sessionFiles: 1 })
    expect(settings.getSourcesChangedSinceSync()).toBe(true)
    expect(start).not.toHaveBeenCalled()
  })
  it('accepts warnings (not_found)', () => {
    const r = addSource({ path: join(dir, 'nope') }, deps)
    expect(r).toMatchObject({ ok: true, code: 'not_found' })
    expect(settings.getSources()[0]).toMatchObject({ status: 'not_found', sessionFiles: 0 })
  })
  it('records no_history for an existing folder without .jsonl files', () => {
    const p = join(dir, 'empty')
    mkdirSync(join(p, 'projects'), { recursive: true })
    expect(addSource({ path: p }, deps)).toMatchObject({ ok: true, code: 'no_history' })
    expect(settings.getSources()[0]).toMatchObject({ status: 'no_history', sessionFiles: 0 })
  })
  it('rejects empty, duplicate, nested and bad shapes without changing settings', () => {
    const p = makeHistory('h')
    addSource({ path: p }, deps)
    settings.setSourcesChangedSinceSync(false)
    expect(addSource({ path: p }, deps)).toEqual({ ok: false, code: 'duplicate' })
    expect(addSource({ path: join(p, 'projects') }, deps)).toEqual({
      ok: false,
      code: 'duplicate'
    })
    expect(addSource({ path: join(p, 'projects', 'a') }, deps)).toEqual({
      ok: false,
      code: 'nested'
    })
    expect(addSource({ path: '  ' }, deps)).toEqual({ ok: false, code: 'empty' })
    expect(addSource(null, deps)).toEqual({ ok: false, code: 'invalid_input' })
    expect(addSource({ path: 3 }, deps)).toEqual({ ok: false, code: 'invalid_input' })
    expect(settings.getSources()).toHaveLength(1)
    expect(settings.getSourcesChangedSinceSync()).toBe(false)
  })
  it('remove deletes the setting, flags changed, never starts a sync', () => {
    const r = addSource({ path: makeHistory('h') }, deps)
    if (!r.ok) throw new Error('add failed')
    settings.setSourcesChangedSinceSync(false)
    expect(removeSource({ id: r.id }, deps)).toEqual({ ok: true })
    expect(settings.getSources()).toEqual([])
    expect(settings.getSourcesChangedSinceSync()).toBe(true)
    expect(start).not.toHaveBeenCalled()
  })
  it('remove rejects unknown ids and bad shapes', () => {
    expect(removeSource({ id: 'zzz' }, deps)).toEqual({ ok: false, code: 'not_found' })
    expect(removeSource({ id: 1 }, deps)).toEqual({ ok: false, code: 'invalid_input' })
    expect(removeSource(undefined, deps)).toEqual({ ok: false, code: 'invalid_input' })
  })
})

describe('sources:completeSetup', () => {
  it('refuses without consent, and does not save or start', () => {
    expect(completeSourceSetup({ path: makeHistory('h') }, deps, runner)).toEqual({
      ok: false,
      code: 'no_consent'
    })
    settings.grantConsent()
    settings.revokeConsent()
    expect(completeSourceSetup({ path: makeHistory('h') }, deps, runner).ok).toBe(false)
    expect(settings.getSources()).toEqual([])
    expect(start).not.toHaveBeenCalled()
  })
  it('saves the source and starts exactly once', () => {
    settings.grantConsent()
    expect(completeSourceSetup({ path: makeHistory('h') }, deps, runner)).toEqual({
      ok: true,
      started: true
    })
    expect(settings.getSources()).toHaveLength(1)
    expect(settings.getSources()[0]).toMatchObject({ status: 'found', sessionFiles: 1 })
    expect(start).toHaveBeenCalledTimes(1)
  })
  it('accepts an empty or missing default folder', () => {
    settings.grantConsent()
    expect(completeSourceSetup({ path: join(dir, 'nope') }, deps, runner)).toEqual({
      ok: true,
      started: true
    })
    expect(settings.getSources()[0]).toMatchObject({ status: 'not_found', sessionFiles: 0 })
  })
  it('refuses when sources already exist', () => {
    settings.grantConsent()
    addSource({ path: makeHistory('h') }, deps)
    expect(completeSourceSetup({ path: makeHistory('g') }, deps, runner)).toEqual({
      ok: false,
      code: 'already_setup'
    })
    expect(start).not.toHaveBeenCalled()
  })
  it('rejects empty and bad shapes', () => {
    settings.grantConsent()
    expect(completeSourceSetup({ path: '' }, deps, runner)).toEqual({
      ok: false,
      code: 'empty'
    })
    expect(completeSourceSetup('x', deps, runner)).toEqual({
      ok: false,
      code: 'invalid_input'
    })
    expect(start).not.toHaveBeenCalled()
  })
  it('reports started:false when the runner refuses', () => {
    settings.grantConsent()
    start.mockReturnValueOnce({ started: false })
    expect(completeSourceSetup({ path: makeHistory('h') }, deps, runner)).toEqual({
      ok: true,
      started: false
    })
  })
})
