import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CONSENT_POLICY_VERSION,
  createSettingsStore,
  getSettingsPath
} from '../../../../src/main/domains/settings/settings-store'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'settings-'))
  file = getSettingsPath(dir)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const DEFAULTS = {
  schemaVersion: 1,
  consent: { status: 'not_granted', grantedAt: null, policyVersion: CONSENT_POLICY_VERSION },
  sources: [],
  sourcesChangedSinceSync: false,
  retention: { days: null },
  pricing: { overrides: {}, appliedHash: null, lastRecalculatedAt: null }
}

describe('settings store', () => {
  it('defaults when the file is missing', () => {
    const s = createSettingsStore(file)
    expect(s.read()).toEqual(DEFAULTS)
    expect(s.getConsentState()).toEqual({
      status: 'not_granted',
      grantedAt: null,
      policyVersion: CONSENT_POLICY_VERSION,
      currentPolicyVersion: CONSENT_POLICY_VERSION
    })
  })
  it('round trips grant and revoke', () => {
    const s = createSettingsStore(file)
    const g = s.grantConsent(new Date('2026-01-02T03:04:05.000Z'))
    expect(g).toEqual({
      status: 'granted',
      grantedAt: '2026-01-02T03:04:05.000Z',
      policyVersion: CONSENT_POLICY_VERSION,
      currentPolicyVersion: CONSENT_POLICY_VERSION
    })
    expect(s.getConsentState()).toEqual(g)
    expect(s.revokeConsent().status).toBe('revoked')
    expect(s.getConsentState().grantedAt).toBeNull()
  })
  it('persists across reopen', () => {
    createSettingsStore(file).grantConsent()
    expect(createSettingsStore(file).getConsentState().status).toBe('granted')
  })
  it.each([
    '{not json',
    '',
    'null',
    '[]',
    '{"consent":5}',
    '{"consent":{"granted":true}}',
    '{"consent":{"status":"bogus","grantedAt":null,"policyVersion":1}}'
  ])('falls back to defaults for corrupt content %j', (content) => {
    writeFileSync(file, content)
    expect(createSettingsStore(file).read()).toEqual(DEFAULTS)
  })
  it('resets a file in the old shape to defaults', () => {
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        consent: { granted: true, grantedAt: '2026-01-01T00:00:00.000Z', policyVersion: 1 },
        lastSyncedAt: '2026-01-01T00:00:00.000Z'
      })
    )
    expect(createSettingsStore(file).read()).toEqual(DEFAULTS)
  })

  describe('four consent states', () => {
    const write = (status: string, policyVersion: number): void =>
      writeFileSync(
        file,
        JSON.stringify({
          ...DEFAULTS,
          consent: { status, grantedAt: '2026-01-01T00:00:00.000Z', policyVersion }
        })
      )
    it.each([
      ['not_granted', CONSENT_POLICY_VERSION, 'not_granted'],
      ['granted', CONSENT_POLICY_VERSION, 'granted'],
      ['revoked', CONSENT_POLICY_VERSION, 'revoked'],
      ['granted', CONSENT_POLICY_VERSION - 1, 'outdated'],
      ['revoked', CONSENT_POLICY_VERSION - 1, 'revoked']
    ])('%s at policy %i is %s', (status, version, expected) => {
      write(status, version)
      expect(createSettingsStore(file).getConsentState().status).toBe(expected)
    })
  })

  it('revoke keeps sources, retention and the changed flag', () => {
    const s = createSettingsStore(file)
    const src = [{ id: 'a', path: '/x/.claude', lastSyncedAt: '2026-01-01T00:00:00.000Z' }]
    s.grantConsent()
    s.setSources(src)
    s.setRetention({ days: 30 })
    s.setSourcesChangedSinceSync(true)
    s.revokeConsent()
    expect(s.getSources()).toEqual(src)
    expect(s.getRetention()).toEqual({ days: 30 })
    expect(s.getSourcesChangedSinceSync()).toBe(true)
  })

  it('validates retention days', () => {
    const s = createSettingsStore(file)
    s.setRetention({ days: 90 })
    for (const bad of [0, -1, 1.5, Number.NaN, Infinity, '30' as unknown as number]) {
      expect(() => s.setRetention({ days: bad })).toThrow()
    }
    expect(s.getRetention()).toEqual({ days: 90 })
    s.setRetention({ days: null })
    expect(s.getRetention()).toEqual({ days: null })
  })
  it('falls back per field for invalid sub-fields', () => {
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        consent: { status: 'granted', grantedAt: 'nope', policyVersion: CONSENT_POLICY_VERSION },
        sources: [{ id: 'a', path: '/p', lastSyncedAt: 'bad' }, { id: 5 }, 'x'],
        sourcesChangedSinceSync: 'yes',
        retention: { days: -3 },
        lastSyncedAt: 'bad'
      })
    )
    const r = createSettingsStore(file).read()
    expect(r.consent.grantedAt).toBeNull()
    expect(r.sources).toEqual([{ id: 'a', path: '/p', lastSyncedAt: null }])
    expect(r.sourcesChangedSinceSync).toBe(false)
    expect(r.retention.days).toBeNull()
    expect(r.lastSyncedAt).toBeUndefined()
  })
  it('keeps a recorded source status and drops an invalid one', () => {
    const s = createSettingsStore(file)
    s.setSources([
      { id: 'a', path: '/a', lastSyncedAt: null, status: 'no_history', sessionFiles: 0 },
      { id: 'b', path: '/b', lastSyncedAt: null, status: 'bogus' as never, sessionFiles: 3 },
      { id: 'c', path: '/c', lastSyncedAt: null }
    ])
    expect(s.getSources()).toEqual([
      { id: 'a', path: '/a', lastSyncedAt: null, status: 'no_history', sessionFiles: 0 },
      { id: 'b', path: '/b', lastSyncedAt: null },
      { id: 'c', path: '/c', lastSyncedAt: null }
    ])
  })
  it('writes atomically and leaves no temp file', () => {
    const s = createSettingsStore(file)
    s.grantConsent()
    s.setRetention({ days: 7 })
    s.setLastSyncedAt('2026-01-01T00:00:00.000Z')
    s.revokeConsent()
    expect(readdirSync(dir)).toEqual(['settings.json'])
    expect(() => JSON.parse(readFileSync(file, 'utf8'))).not.toThrow()
  })
  it('ignores a legacy priceOverrides field and drops it on the next write', () => {
    writeFileSync(file, JSON.stringify({ ...DEFAULTS, priceOverrides: [{ model: 'good' }] }))
    const s = createSettingsStore(file)
    expect(s.read()).not.toHaveProperty('priceOverrides')
    s.grantConsent()
    expect(JSON.parse(readFileSync(file, 'utf8'))).not.toHaveProperty('priceOverrides')
  })

  describe('pricing', () => {
    it('cleans invalid overrides on load, logs the drop, keeps valid ones', () => {
      writeFileSync(
        file,
        JSON.stringify({
          ...DEFAULTS,
          pricing: {
            overrides: {
              'claude-opus-5-5': { output: 20, input: -1, bogus: 3 },
              'claude-newmodel-6': { input: 4 },
              'bad-entry': 'x'
            },
            appliedHash: 'sha256:abc',
            lastRecalculatedAt: 'not a date'
          }
        })
      )
      const warn = vi.fn()
      const s = createSettingsStore(file, { warn, error: vi.fn(), info: vi.fn(), debug: vi.fn() })
      expect(s.getPricingSettings()).toEqual({
        overrides: { 'claude-opus-5-5': { output: 20 } },
        appliedHash: 'sha256:abc',
        lastRecalculatedAt: null
      })
      expect(warn).toHaveBeenCalledWith('pricing.override_invalid', expect.anything())
      s.getPricingSettings()
      expect(warn).toHaveBeenCalledTimes(1)
    })
    it('keeps an invalid override on disk across unrelated writes', () => {
      const seeded = {
        'claude-opus-5-5': { output: 20, input: -1, bogus: 3 },
        'claude-newmodel-6': { input: 4 },
        'bad-entry': 'x'
      }
      writeFileSync(
        file,
        JSON.stringify({ ...DEFAULTS, pricing: { ...DEFAULTS.pricing, overrides: seeded } })
      )
      const s = createSettingsStore(file)
      s.setLastSyncedAt('2026-11-21T10:00:00.000Z')
      s.grantConsent()
      s.setAppliedHash('sha256:a')
      s.clearAppliedHash()
      expect(JSON.parse(readFileSync(file, 'utf8')).pricing.overrides).toEqual(seeded)
      expect(s.getPricingSettings().overrides).toEqual({ 'claude-opus-5-5': { output: 20 } })
    })
    it('setOverride replaces every stored key for that model and leaves other entries alone', () => {
      writeFileSync(
        file,
        JSON.stringify({
          ...DEFAULTS,
          pricing: {
            ...DEFAULTS.pricing,
            overrides: {
              'Claude-Opus-5-5-20260101': { output: 1 },
              'claude-opus-5-5[1m]': { input: -1 },
              'claude-sonnet-5-5': { input: -1 }
            }
          }
        })
      )
      const s = createSettingsStore(file)
      s.setOverride('claude-opus-5-5', { output: 30 })
      expect(JSON.parse(readFileSync(file, 'utf8')).pricing.overrides).toEqual({
        'claude-sonnet-5-5': { input: -1 },
        'claude-opus-5-5': { output: 30 }
      })
    })
    it('removeOverride removes every stored key for the model, including invalid ones', () => {
      writeFileSync(
        file,
        JSON.stringify({
          ...DEFAULTS,
          pricing: {
            ...DEFAULTS.pricing,
            overrides: {
              'claude-opus-5-5': { output: 20 },
              'claude-opus-5-5-20260101': { input: -1 },
              'claude-sonnet-5-5': { input: -1 }
            }
          }
        })
      )
      const s = createSettingsStore(file)
      s.removeOverride('claude-opus-5-5')
      expect(JSON.parse(readFileSync(file, 'utf8')).pricing.overrides).toEqual({
        'claude-sonnet-5-5': { input: -1 }
      })
      s.clearOverrides()
      expect(JSON.parse(readFileSync(file, 'utf8')).pricing.overrides).toEqual({})
    })
    it('sets and clears the applied hash, keeping overrides', () => {
      const s = createSettingsStore(file)
      s.setOverride('claude-opus-5-5', { output: 20 })
      s.setAppliedHash('sha256:a', '2026-11-21T10:00:00.000Z')
      s.setAppliedHash('sha256:b')
      expect(s.getPricingSettings()).toEqual({
        overrides: { 'claude-opus-5-5': { output: 20 } },
        appliedHash: 'sha256:b',
        lastRecalculatedAt: '2026-11-21T10:00:00.000Z'
      })
      s.clearAppliedHash()
      expect(s.getPricingSettings().appliedHash).toBeNull()
      expect(s.getPricingSettings().overrides).toEqual({ 'claude-opus-5-5': { output: 20 } })
    })
    it('setOverride keeps only valid fields', () => {
      const s = createSettingsStore(file)
      s.setOverride('claude-opus-5-5', { output: -2, input: 6 })
      expect(s.getPricingSettings().overrides).toEqual({ 'claude-opus-5-5': { input: 6 } })
      s.setOverride('claude-opus-5-5', { output: -2 })
      expect(JSON.parse(readFileSync(file, 'utf8')).pricing.overrides).toEqual({})
    })
  })
})
