import type { Figure } from './common'

export type CallOutcome = 'succeeded' | 'errored' | 'rejected' | 'unknown'

/** One tool call. Its cost is the cost of the response that made it, never split or summed across calls (D22). */
export interface CallRow {
  toolUseId: string
  tool: string
  /** The server of an `mcp__<server>__<tool>` call. */
  mcpServer: string | null
  /** Rejected (the user said no) wins over errored; unknown means no result was recorded. */
  outcome: CallOutcome
  /** The call's time, else its response's. */
  occurredAt: string | null
  /** null is the "Session start" group. */
  turnId: string | null
  /** 1-based; null for "Session start". */
  turnNumber: number | null
  where: { kind: 'main' } | { kind: 'subagent'; agentId: string; agentType: string | null }
  responseCost: Figure<number>
  /** Calls made by the same response. */
  sharedBy: number
  /** For an Agent call: the run it started, separate from the response cost. */
  run: {
    agentId: string
    agentType: string | null
    cost: Figure<number>
    tokens: Figure<number>
    toolCalls: number
    errored: Figure<number>
  } | null
}

export interface CallSort {
  by: 'time' | 'cost'
  dir: 'asc' | 'desc'
}

/** Filters combine with AND; `tools` matches any of its names. */
export interface CallQuery {
  sessionId: string
  errors: boolean
  subagents: boolean
  rejected: boolean
  tools: string[]
  sort: CallSort
}

export interface CallPage {
  /** Every call that matches. One session is bounded, so there is no paging; the renderer virtualises. */
  rows: CallRow[]
  /** Every call in the session. */
  total: number
  /** Every tool with its calls, by name, for the picker. */
  toolCounts: { tool: string; calls: number }[]
  /** The responses behind the matching calls, each counted once. */
  responses: { count: number; cost: Figure<number>; unpriced: number }
}

export type CallsResult =
  { ok: true; data: CallPage } | { ok: false; error: 'no_consent' | 'not_found' }
