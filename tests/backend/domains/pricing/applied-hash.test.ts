import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createSettingsStore,
  type SettingsStore
} from '../../../../src/main/domains/settings/settings-store'
import { resetDatabase } from '../../../../src/main/store/reset'

let dir: string
let settings: SettingsStore
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'applied-hash-'))
  settings = createSettingsStore(join(dir, 'settings.json'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

// The same callbacks src/main/index.ts hands to the import runner.
const onPricedImport = (hash: string): void => {
  if (settings.getPricingSettings().appliedHash === null) settings.setAppliedHash(hash)
}
const onRecalculated = (hash: string, iso: string): void => settings.setAppliedHash(hash, iso)

describe('applied hash rules', () => {
  it('a priced import sets the hash only when it is null', () => {
    onPricedImport('sha256:first')
    onPricedImport('sha256:second')
    expect(settings.getPricingSettings().appliedHash).toBe('sha256:first')
  })

  it('a recalculation overwrites the hash and records the time', () => {
    onPricedImport('sha256:first')
    onRecalculated('sha256:snap', '2026-11-21T10:00:00.000Z')
    expect(settings.getPricingSettings()).toMatchObject({
      appliedHash: 'sha256:snap',
      lastRecalculatedAt: '2026-11-21T10:00:00.000Z'
    })
  })

  it('a database reset clears the hash and keeps the overrides', async () => {
    settings.setOverride('claude-opus-5-5', { output: 20 })
    settings.setAppliedHash('sha256:x')
    await resetDatabase({
      closeHandles: () => {},
      deleteFiles: () => {},
      onDeleted: () => settings.clearAppliedHash(),
      relaunch: () => {}
    })
    expect(settings.getPricingSettings()).toMatchObject({
      appliedHash: null,
      overrides: { 'claude-opus-5-5': { output: 20 } }
    })
  })
})
