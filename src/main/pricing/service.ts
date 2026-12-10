/**
 * Pricing service: bundled price list + custom prices from settings. No electron imports.
 * Validation lives here (C11, C12): the renderer is never trusted.
 */
import {
  effectivePricing,
  TOKEN_RATE_KEYS,
  type EffectivePricing,
  type PriceList,
  type PricingOverrides,
  type TokenRates
} from '../../shared/pricing'
import { normalizeModelId } from '../../shared/model-id'
import type { PricingFieldError, PricingRow, PricingRules } from '../../shared/ipc-contract'
import type { SettingsStore } from '../settings/settings-store'
import { loadBundledPriceList, pricingHash } from './index'

export type SetRatesResult = { ok: true } | { ok: false; errors: PricingFieldError[] }

export interface PricingService {
  /** Null when the bundled list failed to load. */
  bundled: () => { list: PriceList } | { error: string }
  effective: () => { pricing: EffectivePricing; hash: string } | null
  rows: () => PricingRow[]
  rules: () => PricingRules | null
  /** 'stale' when the effective prices differ from the last applied ones. */
  costState: (hasMessages: boolean) => 'current' | 'stale'
  setRates: (modelId: unknown, rates: unknown, detectedIds: string[]) => SetRatesResult
  resetModel: (modelId: string) => void
  resetAll: () => void
}

const rateOf = (r: TokenRates): TokenRates => ({
  input: r.input,
  output: r.output,
  cacheWrite5m: r.cacheWrite5m,
  cacheWrite1h: r.cacheWrite1h,
  cacheRead: r.cacheRead
})

function checkNumber(v: unknown): PricingFieldError['code'] | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 'invalid_number'
  if (v < 0) return 'negative'
  const scaled = v * 1e4
  if (Math.abs(scaled - Math.round(scaled)) >= 1e-7) return 'too_many_decimals'
  return null
}

export function createPricingService(settings: SettingsStore): PricingService {
  const bundled = (): { list: PriceList } | { error: string } => {
    const r = loadBundledPriceList()
    return r.ok ? { list: r.list } : { error: r.error }
  }
  const overrides = (): PricingOverrides => settings.getPricingSettings().overrides

  const effective = (): { pricing: EffectivePricing; hash: string } | null => {
    const b = loadBundledPriceList()
    if (!b.ok) return null
    const pricing = effectivePricing(b.list, overrides())
    return { pricing, hash: pricingHash(pricing) }
  }

  return {
    bundled,
    effective,
    rows: () => {
      const b = loadBundledPriceList()
      if (!b.ok) return []
      const o = overrides()
      const eff = effectivePricing(b.list, o)
      const bundledIds = new Set(b.list.models.map((m) => m.id))
      return eff.models.map((m) => ({
        modelId: m.id,
        label: m.label,
        family: m.family,
        defaults: bundledIds.has(m.id)
          ? rateOf(b.list.models.find((x) => x.id === m.id) as TokenRates)
          : null,
        custom: o[m.id] ? { ...o[m.id] } : null,
        effective: rateOf(m),
        bundled: bundledIds.has(m.id)
      }))
    },
    rules: () => {
      const b = loadBundledPriceList()
      if (!b.ok) return null
      const models: PricingRules['models'] = {}
      for (const m of b.list.models) {
        if (m.longContext || m.fastMultiplier !== undefined)
          models[m.id] = {
            ...(m.longContext ? { longContext: m.longContext } : {}),
            ...(m.fastMultiplier !== undefined ? { fastMultiplier: m.fastMultiplier } : {})
          }
      }
      return {
        models,
        webSearchPerRequest: b.list.tools.webSearchPerRequest,
        inferenceGeoMultiplier: b.list.inferenceGeoMultiplier
      }
    },
    costState: (hasMessages) => {
      const eff = effective()
      const applied = settings.getPricingSettings().appliedHash
      if (!eff) return 'current'
      if (applied === null && !hasMessages) return 'current'
      return eff.hash !== applied ? 'stale' : 'current'
    },
    setRates: (rawId, rates, detectedIds) => {
      const b = loadBundledPriceList()
      // Overrides are keyed by normalised id, the form resolvePrice matches on.
      const modelId = typeof rawId === 'string' ? normalizeModelId(rawId) : ''
      if (!b.ok || modelId === '')
        return { ok: false, errors: [{ field: 'modelId', code: 'unknown_model' }] }
      if (typeof rates !== 'object' || rates === null || Array.isArray(rates))
        return { ok: false, errors: [{ field: 'rates', code: 'required' }] }
      const isBundled = b.list.models.some((m) => normalizeModelId(m.id) === modelId)
      if (!isBundled && !detectedIds.some((d) => normalizeModelId(d) === modelId))
        return { ok: false, errors: [{ field: 'modelId', code: 'unknown_model' }] }

      const errors: PricingFieldError[] = []
      const clean: Partial<TokenRates> = {}
      const input = rates as Record<string, unknown>
      for (const key of Object.keys(input)) {
        if (!(TOKEN_RATE_KEYS as readonly string[]).includes(key))
          errors.push({ field: key, code: 'unknown_field' })
      }
      for (const key of TOKEN_RATE_KEYS) {
        const v = input[key]
        if (v === undefined) {
          if (!isBundled) errors.push({ field: key, code: 'required' })
          continue
        }
        const bad = checkNumber(v)
        if (bad) errors.push({ field: key, code: bad })
        else clean[key] = v as number
      }
      if (errors.length === 0 && Object.keys(clean).length === 0)
        errors.push({ field: 'rates', code: 'required' })
      if (errors.length > 0) return { ok: false, errors }

      // A partial save replaces that model's custom rates; omitted fields return to the default.
      // Other models' stored entries, even ones ignored as invalid, are left as they are.
      settings.setOverride(modelId, clean)
      return { ok: true }
    },
    resetModel: (rawId) => {
      settings.removeOverride(normalizeModelId(rawId))
    },
    resetAll: () => {
      settings.clearOverrides()
    }
  }
}
