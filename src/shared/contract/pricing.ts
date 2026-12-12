export const pricingChannels = {
  pricingGet: 'pricing:get',
  pricingSetRates: 'pricing:setRates',
  pricingResetModel: 'pricing:resetModel',
  pricingResetAll: 'pricing:resetAll',
  pricingRecalculate: 'pricing:recalculate'
} as const

/** Rates in $ per million tokens (configuration values, not money). */
export interface PricingTokenRates {
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
}

export interface PricingRow {
  modelId: string
  label: string
  family: string
  defaults: PricingTokenRates | null
  custom: Partial<PricingTokenRates> | null
  effective: PricingTokenRates
  bundled: boolean
}

export interface PricingRules {
  /** Per bundled model; only models that have the rule are listed. */
  models: Record<
    string,
    {
      longContext?: {
        thresholdInputTokens: number
        inputMultiplier: number
        outputMultiplier: number
      }
      fastMultiplier?: number
    }
  >
  webSearchPerRequest: number
  inferenceGeoMultiplier: Record<string, number>
}

export interface DetectedModel {
  modelId: string
  state: 'unpriced' | 'fallback'
  fallbackModelId: string | null
  requestCount: number
}

export interface PricingGetResult {
  loadError: string | null
  asOf: string | null
  sourceUrl: string | null
  models: PricingRow[]
  rules: PricingRules | null
  /** null without consent. */
  detected: DetectedModel[] | null
  costState: 'current' | 'stale'
  /** Set only while a recalculation is running. */
  recalc: { running: true; sessionsDone: number; sessionsTotal: number } | null
  lastRecalculatedAt: string | null
}

export interface PricingFieldError {
  field: string
  code:
    | 'invalid_number'
    | 'negative'
    | 'too_many_decimals'
    | 'required'
    | 'unknown_model'
    | 'unknown_field'
}

export type PricingSetRatesResult = { ok: true } | { ok: false; errors: PricingFieldError[] }

export type PricingRecalculateResult =
  | { ok: true }
  | { ok: false; code: 'no_consent' | 'busy' | 'not_stale' | 'resetting' | 'no_pricing' }

export interface PricingApi {
  pricing: {
    get: () => Promise<PricingGetResult>
    setRates: (modelId: string, rates: Partial<PricingTokenRates>) => Promise<PricingSetRatesResult>
    resetModel: (modelId: string) => Promise<{ ok: boolean }>
    resetAll: () => Promise<{ ok: boolean }>
    recalculate: () => Promise<PricingRecalculateResult>
  }
}
