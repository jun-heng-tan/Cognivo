import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../src/main/store/connection'
import {
  createSettingsStore,
  type SettingsStore
} from '../../../src/main/domains/settings/settings-store'
import {
  createPricingService,
  type PricingService
} from '../../../src/main/domains/pricing/service'
import {
  handlePricingGet,
  handlePricingRecalculate,
  handlePricingResetAll,
  handlePricingResetModel,
  handlePricingSetRates,
  type PricingDeps
} from '../../../src/main/ipc/pricing'

let dir: string
let db: Database.Database
let settings: SettingsStore
let service: PricingService
let deps: PricingDeps
let status: Record<string, unknown>
const startRecalculate = vi.fn()

function message(id: string, model: string, costStatus: string, pricedModel: string | null): void {
  db.prepare(
    `INSERT INTO sessions (session_id, started_at, ended_at, source_path) VALUES (?, 'a', 'b', 'p') ON CONFLICT DO NOTHING`
  ).run('s1')
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, model, cost_status, priced_model, occurred_at) VALUES (?, 's1', ?, ?, ?, 't')`
  ).run(id, model, costStatus, pricedModel)
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ipc-pricing-'))
  db = openStore(join(dir, 'c.db'))
  settings = createSettingsStore(join(dir, 'settings.json'))
  service = createPricingService(settings)
  status = { state: 'idle', job: 'sync', recalc: null }
  startRecalculate.mockReset()
  startRecalculate.mockReturnValue({ ok: true })
  deps = {
    settings,
    service,
    readDb: db,
    runner: { status: () => status as never, startRecalculate }
  }
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('pricing:get', () => {
  it('returns the price table and rules without consent; detected is null', () => {
    const r = handlePricingGet(deps)
    expect(r.loadError).toBeNull()
    expect(r.models.length).toBeGreaterThan(0)
    expect(r.models[0]).toMatchObject({ bundled: true, custom: null })
    expect(r.rules?.webSearchPerRequest).toBeGreaterThanOrEqual(0)
    expect(r.detected).toBeNull()
  })

  it('lists detected models with consent and excludes custom-priced ones', () => {
    settings.grantConsent()
    message('m1', 'claude-newmodel-6', 'unpriced', null)
    message('m2', 'claude-opus-9', 'fallback', 'claude-opus-5-5')
    message('m3', 'claude-opus-9', 'fallback', 'claude-opus-5-5')
    expect(handlePricingGet(deps).detected).toEqual([
      {
        modelId: 'claude-opus-9',
        state: 'fallback',
        fallbackModelId: 'claude-opus-5-5',
        requestCount: 2
      },
      { modelId: 'claude-newmodel-6', state: 'unpriced', fallbackModelId: null, requestCount: 1 }
    ])
    const all = { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 }
    expect(handlePricingSetRates({ modelId: 'claude-newmodel-6', rates: all }, deps)).toEqual({
      ok: true
    })
    const r = handlePricingGet(deps)
    expect(r.detected?.map((d) => d.modelId)).toEqual(['claude-opus-9'])
    expect(r.models.find((m) => m.modelId === 'claude-newmodel-6')).toMatchObject({
      bundled: false,
      defaults: null,
      custom: all
    })
  })

  it('groups dated and tagged variants under one normalised id, and saves that id', () => {
    settings.grantConsent()
    message('m1', 'claude-newmodel-20261101', 'unpriced', null)
    message('m2', 'claude-newmodel-20261215', 'unpriced', null)
    message('m3', 'claude-newmodel[1m]', 'unpriced', null)
    expect(handlePricingGet(deps).detected).toEqual([
      { modelId: 'claude-newmodel', state: 'unpriced', fallbackModelId: null, requestCount: 3 }
    ])
    const all = { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 }
    // An older renderer may still send the raw dated id: main normalises it before saving.
    expect(
      handlePricingSetRates({ modelId: 'claude-newmodel-20261101', rates: all }, deps)
    ).toEqual({ ok: true })
    expect(Object.keys(settings.getPricingSettings().overrides)).toEqual(['claude-newmodel'])
    expect(handlePricingGet(deps).detected).toEqual([])
    expect(handlePricingResetModel({ modelId: 'claude-newmodel-20261101' }, deps)).toEqual({
      ok: true
    })
    expect(settings.getPricingSettings().overrides).toEqual({})
  })

  it('reports recalc progress only while a recalculation runs', () => {
    status = { state: 'running', job: 'recalculate', recalc: { sessionsDone: 2, sessionsTotal: 5 } }
    expect(handlePricingGet(deps).recalc).toEqual({
      running: true,
      sessionsDone: 2,
      sessionsTotal: 5
    })
    status = { state: 'running', job: 'sync', recalc: null }
    expect(handlePricingGet(deps).recalc).toBeNull()
  })

  it('costState is current with no applied hash and no messages', () => {
    expect(handlePricingGet(deps).costState).toBe('current')
  })

  it('costState is stale with no applied hash but stored messages', () => {
    message('m1', 'claude-opus-5-5', 'priced', 'claude-opus-5-5')
    expect(handlePricingGet(deps).costState).toBe('stale')
  })
})

describe('pricing:setRates / reset', () => {
  const sync = (): void => {
    settings.setAppliedHash(service.effective()!.hash)
  }

  it('a save or reset of one model keeps an unrelated invalid override on disk', () => {
    const file = join(dir, 'settings.json')
    settings.grantConsent()
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    raw.pricing.overrides = { 'claude-sonnet-5-5': { input: -1 } }
    writeFileSync(file, JSON.stringify(raw))
    const stored = (): unknown => JSON.parse(readFileSync(file, 'utf8')).pricing.overrides
    expect(
      handlePricingSetRates({ modelId: 'claude-opus-5-5', rates: { output: 21 } }, deps)
    ).toEqual({ ok: true })
    expect(stored()).toEqual({
      'claude-sonnet-5-5': { input: -1 },
      'claude-opus-5-5': { output: 21 }
    })
    expect(handlePricingResetModel({ modelId: 'claude-opus-5-5' }, deps)).toEqual({ ok: true })
    expect(stored()).toEqual({ 'claude-sonnet-5-5': { input: -1 } })
    expect(
      handlePricingGet(deps).models.find((m) => m.modelId === 'claude-sonnet-5-5')?.custom
    ).toBeNull()
    expect(handlePricingResetAll(deps)).toEqual({ ok: true })
    expect(stored()).toEqual({})
  })

  it('a partial save for a bundled model changes the hash and makes costs stale', () => {
    sync()
    const before = service.effective()!.hash
    expect(handlePricingGet(deps).costState).toBe('current')
    expect(
      handlePricingSetRates({ modelId: 'claude-opus-5-5', rates: { output: 21 } }, deps)
    ).toEqual({
      ok: true
    })
    expect(service.effective()!.hash).not.toBe(before)
    const r = handlePricingGet(deps)
    expect(r.costState).toBe('stale')
    const row = r.models.find((m) => m.modelId === 'claude-opus-5-5')!
    expect(row.custom).toEqual({ output: 21 })
    expect(row.effective.output).toBe(21)
    expect(startRecalculate).not.toHaveBeenCalled()
  })

  it('resetModel and resetAll restore the defaults and the hash', () => {
    sync()
    const base = service.effective()!.hash
    handlePricingSetRates({ modelId: 'claude-opus-5-5', rates: { output: 21 } }, deps)
    handlePricingSetRates({ modelId: 'claude-sonnet-5-5', rates: { input: 1 } }, deps)
    expect(handlePricingResetModel({ modelId: 'claude-opus-5-5' }, deps)).toEqual({ ok: true })
    expect(Object.keys(settings.getPricingSettings().overrides)).toEqual(['claude-sonnet-5-5'])
    expect(handlePricingResetAll(deps)).toEqual({ ok: true })
    expect(settings.getPricingSettings().overrides).toEqual({})
    expect(service.effective()!.hash).toBe(base)
    expect(handlePricingGet(deps).costState).toBe('current')
    expect(handlePricingResetModel({}, deps)).toEqual({ ok: false })
  })

  it('a non-bundled model must be detected and supply all five rates', () => {
    const all = { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 }
    expect(handlePricingSetRates({ modelId: 'claude-newmodel-6', rates: all }, deps)).toEqual({
      ok: false,
      errors: [{ field: 'modelId', code: 'unknown_model' }]
    })
    settings.grantConsent()
    message('m1', 'claude-newmodel-6', 'unpriced', null)
    const partial = handlePricingSetRates(
      { modelId: 'claude-newmodel-6', rates: { input: 1 } },
      deps
    )
    expect(partial).toEqual({
      ok: false,
      errors: ['output', 'cacheWrite5m', 'cacheWrite1h', 'cacheRead'].map((field) => ({
        field,
        code: 'required'
      }))
    })
    expect(handlePricingSetRates({ modelId: 'claude-newmodel-6', rates: all }, deps)).toEqual({
      ok: true
    })
  })

  it('without consent a detected model cannot be added (detected ids unreadable)', () => {
    message('m1', 'claude-newmodel-6', 'unpriced', null)
    const all = { input: 1, output: 2, cacheWrite5m: 3, cacheWrite1h: 4, cacheRead: 5 }
    expect(handlePricingSetRates({ modelId: 'claude-newmodel-6', rates: all }, deps).ok).toBe(false)
  })

  it('reports validation error codes and writes nothing', () => {
    const r = handlePricingSetRates(
      {
        modelId: 'claude-opus-5-5',
        rates: { input: -1, output: 1.23456, cacheRead: Number.NaN, cacheWrite5m: '3', bogus: 1 }
      },
      deps
    )
    expect(r).toEqual({
      ok: false,
      errors: [
        { field: 'bogus', code: 'unknown_field' },
        { field: 'input', code: 'negative' },
        { field: 'output', code: 'too_many_decimals' },
        { field: 'cacheWrite5m', code: 'invalid_number' },
        { field: 'cacheRead', code: 'invalid_number' }
      ]
    })
    expect(settings.getPricingSettings().overrides).toEqual({})
    expect(handlePricingSetRates({ modelId: 'claude-opus-5-5', rates: {} }, deps)).toEqual({
      ok: false,
      errors: [{ field: 'rates', code: 'required' }]
    })
    expect(handlePricingSetRates({ modelId: 'nope', rates: { input: 1 } }, deps).ok).toBe(false)
    expect(
      handlePricingSetRates({ modelId: 'claude-opus-5-5', rates: { input: 0 } }, deps)
    ).toEqual({
      ok: true
    })
  })
})

describe('pricing:recalculate', () => {
  const makeStale = (): void => {
    message('m1', 'claude-opus-5-5', 'priced', 'claude-opus-5-5')
    settings.setAppliedHash('sha256:old')
  }

  it('requires consent, checked in main', () => {
    makeStale()
    expect(handlePricingRecalculate(deps)).toEqual({ ok: false, code: 'no_consent' })
    expect(startRecalculate).not.toHaveBeenCalled()
  })

  it('refuses when costs are current', () => {
    settings.grantConsent()
    expect(handlePricingRecalculate(deps)).toEqual({ ok: false, code: 'not_stale' })
    expect(startRecalculate).not.toHaveBeenCalled()
  })

  it('starts the runner when stale, and passes runner codes through', () => {
    settings.grantConsent()
    makeStale()
    expect(handlePricingRecalculate(deps)).toEqual({ ok: true })
    expect(startRecalculate).toHaveBeenCalledTimes(1)
    startRecalculate.mockReturnValue({ ok: false, code: 'busy' })
    expect(handlePricingRecalculate(deps)).toEqual({ ok: false, code: 'busy' })
    startRecalculate.mockReturnValue({ ok: false, code: 'resetting' })
    expect(handlePricingRecalculate(deps)).toEqual({ ok: false, code: 'resetting' })
  })
})
