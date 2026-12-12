import type { DASHBOARD_RANGES } from '../dashboard'
import type { CertaintyLabel, NullReason } from './common'

export const dashboardChannels = {
  dashboardGet: 'dashboard:get'
} as const

export type DashboardRangeId = (typeof DASHBOARD_RANGES)[number]

/** A preset period, or a custom span of whole local days ('YYYY-MM-DD', inclusive). */
export type DashboardSelection =
  { range: DashboardRangeId } | { range: 'custom'; from: string; to: string }

export type DashboardRequest = DashboardSelection

/** Money is integer micro-dollars (1 USD = 1_000_000). */
export interface DashboardMoney {
  microUsd: number | null
  label: CertaintyLabel
  reason?: NullReason
}

export interface DashboardRangeInfo {
  id: DashboardRangeId | 'custom'
  fromIso: string | null
  toIso: string
  granularity: 'hour' | 'day' | 'week'
  timeZone: string
}

/** Estimated cost at API list prices, summed from the usage rollup (running sessions included). */
export interface DashboardSpend {
  microUsd: number | null
  label: CertaintyLabel
  /** Distinct sessions with a priced cost in the range. */
  sessionCount: number
  /** Messages in range whose model has no price; not in the total. */
  unpricedCount: number
  /** Messages in range missing an input or output token count; not in the total. */
  incompleteCount: number
  reason?: NullReason
}

export interface DashboardCount {
  value: number
  label: CertaintyLabel
}

export interface DashboardPoint {
  bucketStart: string
  /** Null when no priced message falls in the bucket. */
  microUsd: number | null
}

export interface DashboardProjectShare {
  name: string
  microUsd: number
  share: number
  label: CertaintyLabel
}

export interface DashboardModelRow {
  model: string
  microUsd: number | null
  requests: number
  label: CertaintyLabel
  /** Distinct sessions in range with rollup activity for this model. */
  sessions: number
  /** microUsd / sessions, rounded; null when there is no cost or no sessions. */
  avgMicroUsdPerSession: number | null
  /** Why microUsd is null; absent when it has a value. */
  reason?: NullReason
  /** Measured token counts; null when the model has no recorded value for that type. */
  tokens: {
    input: number | null
    output: number | null
    cache_read: number | null
    cache_creation: number | null
  }
}

export interface DashboardTokenSlice {
  kind: 'input' | 'output' | 'cache_creation' | 'cache_read'
  tokens: number | null
  label: CertaintyLabel
}

export interface DashboardData {
  range: DashboardRangeInfo
  headline: {
    spend: DashboardSpend
    sessions: DashboardCount
    projects: DashboardCount
    toolErrorRate: {
      value: number | null
      label: CertaintyLabel
      reason?: NullReason
      toolCalls: number
    }
  }
  points: DashboardPoint[]
  pointsLabel: CertaintyLabel
  byProject: DashboardProjectShare[]
  byModel: DashboardModelRow[]
  tokenMix: DashboardTokenSlice[]
  /** True when prices changed since stored costs were calculated (Pricing → Recalculate). */
  costsStale: boolean
}

export type DashboardResult = { ok: true; data: DashboardData } | { ok: false; error: 'no_consent' }

export interface DashboardApi {
  dashboard: {
    get: (request: DashboardSelection) => Promise<DashboardResult>
  }
}
