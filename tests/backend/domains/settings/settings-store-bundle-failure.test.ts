import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CONSENT_POLICY_VERSION,
  createSettingsStore,
  getSettingsPath
} from '../../../../src/main/domains/settings/settings-store'

// The bundled price list fails to load (a broken build). Own file so the mock stays here.
vi.mock('../../../../src/main/domains/pricing', () => ({
  loadBundledPriceList: () => ({ ok: false, error: 'price list is not an object' })
}))

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'settings-bundle-'))
  file = getSettingsPath(dir)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('settings store when the bundled price list cannot load', () => {
  it('uses no custom prices but keeps them on disk across writes', () => {
    const overrides = { 'claude-opus-5-5': { output: 20 }, 'claude-new': { input: 1 } }
    writeFileSync(
      file,
      JSON.stringify({
        schemaVersion: 1,
        consent: { status: 'granted', grantedAt: null, policyVersion: CONSENT_POLICY_VERSION },
        sources: [],
        sourcesChangedSinceSync: false,
        retention: { days: null },
        pricing: { overrides, appliedHash: 'sha256:a', lastRecalculatedAt: null }
      })
    )
    const s = createSettingsStore(file)
    expect(s.getPricingSettings().overrides).toEqual({})
    s.setLastSyncedAt('2026-11-21T10:00:00.000Z')
    s.clearAppliedHash()
    expect(JSON.parse(readFileSync(file, 'utf8')).pricing.overrides).toEqual(overrides)
  })
})
