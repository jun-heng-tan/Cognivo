import type { Figure } from './common'

/** One turn from stored figures only; null turnId is the "Session start" group before the first prompt. */
export interface TurnFigureRow {
  turnId: string | null
  /** 1-based; null for "Session start". */
  number: number | null
  promptedAt: string | null
  durationMs: Figure<number>
  tokens: Figure<number>
  cost: Figure<number>
  toolCalls: number
  tools: { name: string; calls: number }[]
  /** Calls that errored (a rejected call is not errored). */
  erroredCalls: number
  /** Distinct tools with an errored call. */
  erroredTools: string[]
  /** Cost of the responses that made an errored call, each counted once. */
  erroredCost: Figure<number>
  skills: string[]
  hasCompaction: boolean
  subagentRuns: { agentId: string; agentType: string | null }[]
}

export interface TurnFigures {
  /** The start group first (only when something lands in it), then one row per turn. */
  rows: TurnFigureRow[]
}

export type TurnFiguresResult =
  { ok: true; data: TurnFigures } | { ok: false; error: 'no_consent' | 'not_found' }
