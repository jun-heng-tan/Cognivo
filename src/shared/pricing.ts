/**
 * Pricing core: price-list types, validation, override handling, model matching and per-message
 * cost. Pure and JSON-safe, so it runs in main, a worker and the renderer. 1 USD per million
 * tokens equals 1 micro-dollar per token.
 */
import { normalizeModelId } from './model-id'

export interface TokenRates {
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
}

export interface ModelPrice extends TokenRates {
  id: string
  label: string
  family: string
  longContext?: { thresholdInputTokens: number; inputMultiplier: number; outputMultiplier: number }
  fastMultiplier?: number
}

export interface PriceList {
  schemaVersion: 1
  source: string
  asOf: string
  models: ModelPrice[]
  families: Record<string, string>
  tools: { webSearchPerRequest: number }
  inferenceGeoMultiplier: Record<string, number>
}

export type PricingOverrides = Record<string, Partial<TokenRates>>
export type CostStatus = 'priced' | 'fallback' | 'unpriced' | 'incomplete'

/** The bundled list with overrides applied; `customIds` are the model ids with any override. */
export interface EffectivePricing extends PriceList {
  customIds: string[]
}

export const TOKEN_RATE_KEYS = [
  'input',
  'output',
  'cacheWrite5m',
  'cacheWrite1h',
  'cacheRead'
] as const

export interface PriceMessageInput {
  model: string | null
  inputTokens: number | null
  outputTokens: number | null
  cacheCreation5mTokens: number | null
  cacheCreation1hTokens: number | null
  cacheCreationTokens: number | null
  cacheReadTokens: number | null
  webSearchRequests: number | null
  speed: string | null
  inferenceGeo: string | null
}

const isRate = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Strict validation of a price list; the first problem found is returned. */
export function validatePriceList(
  raw: unknown
): { ok: true; list: PriceList } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: 'price list is not an object' }
  if (raw.schemaVersion !== 1) return { ok: false, error: 'unsupported schemaVersion' }
  if (typeof raw.source !== 'string' || typeof raw.asOf !== 'string')
    return { ok: false, error: 'source and asOf must be strings' }
  if (!Array.isArray(raw.models)) return { ok: false, error: 'models must be an array' }
  const ids = new Set<string>()
  for (const m of raw.models as unknown[]) {
    if (!isObj(m) || typeof m.id !== 'string' || m.id === '')
      return { ok: false, error: 'model without an id' }
    if (ids.has(m.id)) return { ok: false, error: `duplicate model id ${m.id}` }
    ids.add(m.id)
    if (typeof m.label !== 'string' || typeof m.family !== 'string')
      return { ok: false, error: `${m.id}: label and family must be strings` }
    for (const k of TOKEN_RATE_KEYS)
      if (!isRate(m[k])) return { ok: false, error: `${m.id}: invalid ${k}` }
    if (m.fastMultiplier !== undefined && !isRate(m.fastMultiplier))
      return { ok: false, error: `${m.id}: invalid fastMultiplier` }
    if (m.longContext !== undefined) {
      const lc = m.longContext
      if (
        !isObj(lc) ||
        !isRate(lc.thresholdInputTokens) ||
        !isRate(lc.inputMultiplier) ||
        !isRate(lc.outputMultiplier)
      )
        return { ok: false, error: `${m.id}: invalid longContext` }
    }
  }
  if (!isObj(raw.families)) return { ok: false, error: 'families must be an object' }
  for (const [fam, id] of Object.entries(raw.families))
    if (typeof id !== 'string' || !ids.has(id))
      return { ok: false, error: `family ${fam} points to unknown model` }
  if (!isObj(raw.tools) || !isRate(raw.tools.webSearchPerRequest))
    return { ok: false, error: 'invalid tools.webSearchPerRequest' }
  if (!isObj(raw.inferenceGeoMultiplier))
    return { ok: false, error: 'invalid inferenceGeoMultiplier' }
  for (const [geo, v] of Object.entries(raw.inferenceGeoMultiplier))
    if (!isRate(v)) return { ok: false, error: `invalid geo multiplier ${geo}` }
  return { ok: true, list: raw as unknown as PriceList }
}

export const hasMaxDecimals = (v: number, places: number): boolean => {
  const scaled = v * 10 ** places
  return Math.abs(scaled - Math.round(scaled)) < 1e-7
}

/**
 * Keeps only valid override fields, keyed by normalised model id; every drop is reported with a
 * reason. When two keys normalise to the same id, the later one wins.
 */
export function sanitizeOverrides(
  raw: unknown,
  bundled: PriceList
): { overrides: PricingOverrides; dropped: { modelId: string; reason: string }[] } {
  const overrides: PricingOverrides = {}
  const dropped: { modelId: string; reason: string }[] = []
  if (!isObj(raw)) return { overrides, dropped }
  const known = new Set(bundled.models.map((m) => normalizeModelId(m.id)))
  for (const [rawId, entry] of Object.entries(raw)) {
    const modelId = normalizeModelId(rawId)
    if (!isObj(entry)) {
      dropped.push({ modelId, reason: 'entry is not an object' })
      continue
    }
    const clean: Partial<TokenRates> = {}
    for (const [key, value] of Object.entries(entry)) {
      if (!(TOKEN_RATE_KEYS as readonly string[]).includes(key)) {
        dropped.push({ modelId, reason: `unknown key ${key}` })
      } else if (!isRate(value)) {
        dropped.push({ modelId, reason: `${key} is not a finite number >= 0` })
      } else if (!hasMaxDecimals(value, 4)) {
        dropped.push({ modelId, reason: `${key} has more than 4 decimal places` })
      } else clean[key as keyof TokenRates] = value
    }
    if (!known.has(modelId) && TOKEN_RATE_KEYS.some((k) => clean[k] === undefined)) {
      dropped.push({ modelId, reason: 'a model not in the bundle needs all five rates' })
      continue
    }
    if (Object.keys(clean).length === 0) continue
    if (overrides[modelId]) dropped.push({ modelId, reason: 'duplicate after normalising' })
    overrides[modelId] = clean
  }
  return { overrides, dropped }
}

/** Merges overrides over the bundled entries and adds full entries for non-bundled models. */
export function effectivePricing(
  bundled: PriceList,
  overrides: PricingOverrides
): EffectivePricing {
  const ids = new Set(bundled.models.map((m) => m.id))
  const models: ModelPrice[] = bundled.models.map((m) => ({ ...m, ...overrides[m.id] }))
  for (const [id, o] of Object.entries(overrides)) {
    if (ids.has(id)) continue
    const family = Object.keys(bundled.families).find((f) => id.includes(f)) ?? 'unknown'
    models.push({
      id,
      label: id,
      family,
      input: o.input ?? 0,
      output: o.output ?? 0,
      cacheWrite5m: o.cacheWrite5m ?? 0,
      cacheWrite1h: o.cacheWrite1h ?? 0,
      cacheRead: o.cacheRead ?? 0
    })
  }
  return { ...bundled, models, customIds: Object.keys(overrides) }
}

/**
 * Exact id, then longest id prefix, then model family; null when nothing matches. Both sides are
 * normalised. A prefix must end at a `-`, and a numeric continuation (`claude-fable-5` for
 * `claude-fable-5-2`) is a different version, so it falls through to the family price.
 */
export function resolvePrice(
  model: string | null,
  pricing: PriceList
): { price: ModelPrice; match: 'exact' | 'prefix' | 'fallback' } | null {
  if (!model || model.trim() === '') return null
  const id = normalizeModelId(model)
  if (id === '') return null
  const exact = pricing.models.find((m) => normalizeModelId(m.id) === id)
  if (exact) return { price: exact, match: 'exact' }
  let best: ModelPrice | null = null
  let bestLen = 0
  for (const m of pricing.models) {
    const listId = normalizeModelId(m.id)
    if (!id.startsWith(listId + '-') || /^\d/.test(id.slice(listId.length + 1))) continue
    if (listId.length > bestLen) {
      best = m
      bestLen = listId.length
    }
  }
  if (best) return { price: best, match: 'prefix' }
  const family = Object.keys(pricing.families).find((f) => id.includes(f))
  if (family) {
    const price = pricing.models.find((m) => m.id === pricing.families[family])
    if (price) return { price, match: 'fallback' }
  }
  return null
}

/** Prices one message in whole micro-dollars (rounded once); see Derived_Cost_Spec section 2. */
export function priceMessage(
  msg: PriceMessageInput,
  pricing: PriceList
): { microUsd: number | null; status: CostStatus; pricedModel: string | null } {
  const resolved = resolvePrice(msg.model, pricing)
  const pricedModel = resolved?.price.id ?? null
  if (msg.inputTokens === null || msg.outputTokens === null)
    return { microUsd: null, status: 'incomplete', pricedModel }
  if (!resolved) return { microUsd: null, status: 'unpriced', pricedModel: null }
  const { price, match } = resolved

  const n = (v: number | null): number => v ?? 0
  const noSplit = msg.cacheCreation5mTokens === null && msg.cacheCreation1hTokens === null
  const cw5m = noSplit ? n(msg.cacheCreationTokens) : n(msg.cacheCreation5mTokens)
  const cw1h = noSplit ? 0 : n(msg.cacheCreation1hTokens)
  const cacheRead = n(msg.cacheReadTokens)

  let inMult = 1
  let outMult = 1
  const lc = price.longContext
  if (lc && msg.inputTokens + cacheRead + cw5m + cw1h > lc.thresholdInputTokens) {
    inMult = lc.inputMultiplier
    outMult = lc.outputMultiplier
  }
  let cost =
    (msg.inputTokens * price.input +
      cw5m * price.cacheWrite5m +
      cw1h * price.cacheWrite1h +
      cacheRead * price.cacheRead) *
      inMult +
    msg.outputTokens * price.output * outMult
  if (msg.speed === 'fast' && price.fastMultiplier !== undefined) cost *= price.fastMultiplier
  const geo =
    msg.inferenceGeo !== null ? pricing.inferenceGeoMultiplier[msg.inferenceGeo] : undefined
  if (geo !== undefined) cost *= geo
  cost += n(msg.webSearchRequests) * pricing.tools.webSearchPerRequest * 1e6
  return {
    microUsd: Math.round(cost),
    status: match === 'fallback' ? 'fallback' : 'priced',
    pricedModel
  }
}

/**
 * Deterministic JSON (sorted keys, models sorted by id) for hashing. Price-affecting fields only, so
 * a new asOf, source or label does not make stored costs out of date. When adding a field that
 * changes priceMessage's result, add it here.
 */
export function canonicalPricingJson(pricing: PriceList | EffectivePricing): string {
  const sort = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(sort)
    if (isObj(v))
      return Object.fromEntries(
        Object.keys(v)
          .sort()
          .map((k) => [k, sort(v[k])])
      )
    return v
  }
  const models = [...pricing.models]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((m) => ({
      id: m.id,
      input: m.input,
      output: m.output,
      cacheWrite5m: m.cacheWrite5m,
      cacheWrite1h: m.cacheWrite1h,
      cacheRead: m.cacheRead,
      ...(m.longContext ? { longContext: m.longContext } : {}),
      ...(m.fastMultiplier !== undefined ? { fastMultiplier: m.fastMultiplier } : {})
    }))
  return JSON.stringify(
    sort({
      models,
      families: pricing.families,
      tools: pricing.tools,
      inferenceGeoMultiplier: pricing.inferenceGeoMultiplier
    })
  )
}
