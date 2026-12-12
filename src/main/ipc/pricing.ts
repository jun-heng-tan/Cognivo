import type Database from 'better-sqlite3'
import {
  pricingResetModelRequestSchema,
  pricingSetRatesRequestSchema
} from '@shared/contract/pricing.schema'
import type {
  DetectedModel,
  PricingGetResult,
  PricingRecalculateResult,
  PricingSetRatesResult
} from '@shared/ipc-contract'
import { normalizeModelId } from '@shared/model-id'
import type { ImportRunner } from '@main/worker/runner'
import type { PricingService } from '@main/domains/pricing/service'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { hasMessages } from '@main/store/repositories/api-messages'
import { parseInput } from './guard'

export interface PricingDeps {
  settings: SettingsStore
  service: PricingService
  runner: Pick<ImportRunner, 'status' | 'startRecalculate'>
  /** Read-only connection. */
  readDb: Database.Database
}

const hasConsent = (settings: SettingsStore): boolean =>
  settings.getConsentState().status === 'granted'

/** Models seen in stored data that the effective prices do not price exactly. */
function detectedModels(deps: PricingDeps): DetectedModel[] {
  const rows = deps.readDb
    .prepare(
      `SELECT model, cost_status AS status, priced_model AS pricedModel, COUNT(*) AS n
       FROM api_messages WHERE cost_status IN ('unpriced','fallback')
       GROUP BY model, cost_status, priced_model`
    )
    .all() as {
    model: string | null
    status: 'unpriced' | 'fallback'
    pricedModel: string | null
    n: number
  }[]
  // Overrides are keyed by normalised id, so dated or tagged variants group under it.
  const custom = new Set(Object.keys(deps.settings.getPricingSettings().overrides))
  const byModel = new Map<string, DetectedModel>()
  for (const r of rows) {
    if (r.model === null) continue
    const id = normalizeModelId(r.model)
    if (id === '' || custom.has(id)) continue
    const prev = byModel.get(id)
    if (prev) prev.requestCount += r.n
    else
      byModel.set(id, {
        modelId: id,
        state: r.status,
        fallbackModelId: r.status === 'fallback' ? r.pricedModel : null,
        requestCount: r.n
      })
  }
  return [...byModel.values()].sort((a, b) => b.requestCount - a.requestCount)
}

export function handlePricingGet(deps: PricingDeps): PricingGetResult {
  const b = deps.service.bundled()
  const ps = deps.settings.getPricingSettings()
  const status = deps.runner.status()
  const recalc =
    status.state === 'running' && status.job === 'recalculate' && status.recalc
      ? { running: true as const, ...status.recalc }
      : null
  const detected = hasConsent(deps.settings) ? detectedModels(deps) : null
  const base = {
    detected,
    costState: deps.service.costState(hasMessages(deps.readDb)),
    recalc,
    lastRecalculatedAt: ps.lastRecalculatedAt
  }
  if ('error' in b)
    return { ...base, loadError: b.error, asOf: null, sourceUrl: null, models: [], rules: null }
  return {
    ...base,
    loadError: null,
    asOf: b.list.asOf,
    sourceUrl: b.list.source,
    models: deps.service.rows(),
    rules: deps.service.rules()
  }
}

export function handlePricingSetRates(input: unknown, deps: PricingDeps): PricingSetRatesResult {
  const o = parseInput(pricingSetRatesRequestSchema, input) ?? {
    modelId: undefined,
    rates: undefined
  }
  // Detected ids are only readable with consent; without it only bundled models can be edited.
  const detectedIds = hasConsent(deps.settings) ? detectedModels(deps).map((d) => d.modelId) : []
  // A model that already has a custom price stays editable after it leaves the detected list.
  const customIds = Object.keys(deps.settings.getPricingSettings().overrides)
  return deps.service.setRates(o.modelId, o.rates, [...detectedIds, ...customIds])
}

export function handlePricingResetModel(input: unknown, deps: PricingDeps): { ok: boolean } {
  const request = parseInput(pricingResetModelRequestSchema, input)
  if (request === null) return { ok: false }
  deps.service.resetModel(request.modelId)
  return { ok: true }
}

export function handlePricingResetAll(deps: PricingDeps): { ok: boolean } {
  deps.service.resetAll()
  return { ok: true }
}

export function handlePricingRecalculate(deps: PricingDeps): PricingRecalculateResult {
  if (!hasConsent(deps.settings)) return { ok: false, code: 'no_consent' }
  if (deps.service.costState(hasMessages(deps.readDb)) === 'current')
    return { ok: false, code: 'not_stale' }
  return deps.runner.startRecalculate()
}
