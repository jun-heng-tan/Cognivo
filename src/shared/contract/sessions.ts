import type { SESSION_SORTS } from '../sessions'
import type { CallQuery, CallsResult } from './calls'
import type { Figure } from './common'
import type { BulkEdit, BulkUpdateResult, LabelOption, LabelUpdate, SessionLabels } from './labels'
import type { TurnFiguresResult } from './turn-figures'

export const sessionsChannels = {
  sessionsList: 'sessions:list',
  sessionsGet: 'sessions:get',
  sessionsUpdate: 'sessions:update',
  sessionsBulkUpdate: 'sessions:bulk-update',
  sessionsSubagentDescriptions: 'sessions:subagent-descriptions',
  sessionsCalls: 'sessions:calls',
  sessionsTurnFigures: 'sessions:turn-figures'
} as const

/** Always descending; "not available" sorts last. */
export type SessionSort = (typeof SESSION_SORTS)[number]

/** A rating range (1 to 5, inclusive), only sessions not rated, or any. */
export type RatingFilter = { min: number; max: number } | 'not_rated' | null

/** Sessions list filters. Dates are whole local days ('YYYY-MM-DD', inclusive) of the session start. */
export interface SessionListQuery {
  page: number
  sort: SessionSort
  /** Matches title, project, task, tags and rating note, case-insensitive. Empty means no search. */
  search: string
  /** Project names (last folder segment, or "Unknown"); empty means all. */
  projects: string[]
  /** Normalized model ids; a session matches if any response used one. Empty means all. */
  models: string[]
  /** Task type names; a session matches if it has any of them. Empty means all. */
  taskTypes: string[]
  /** Task names; empty means all. */
  tasks: string[]
  /** Tag names; a session matches if it has any of them. Empty means all. */
  tags: string[]
  rating: RatingFilter
  from: string | null
  to: string | null
}

/** A session card: stored figures only, never conversation text. */
export interface SessionCard {
  sessionId: string
  /** The user's title, else Claude Code's ai-title; null shows "Untitled session · date, time". */
  title: string | null
  startedAt: string | null
  /** First to last activity. */
  durationMs: Figure<number>
  /** The user's project; the folder name until labels exist. */
  project: string
  /** Estimated cost at API list prices, subagents included. */
  cost: Figure<number> & { uncostedMessages: number }
  /** Input + output + cache read + cache write, subagents included. */
  totalTokens: Figure<number>
  erroredToolCalls: Figure<number>
  /** Distinct skill names attributed to responses, most used first. */
  skills: string[]
  gitBranch: string | null
  /** 1 to 5; null is "Not rated", never 0. */
  rating: number | null
  task: string | null
  taskTypes: string[]
  tags: string[]
}

export interface SessionListPage {
  items: SessionCard[]
  /** Sessions matching the filters. */
  total: number
  /** The page served, clamped to [1, pageCount]. */
  page: number
  pageCount: number
  pageSize: number
  /** Values the filters can offer, across all sessions. */
  options: {
    projects: string[]
    models: string[]
    tasks: string[]
    tags: string[]
    taskTypes: string[]
  }
}

export type SessionListResult =
  { ok: true; data: SessionListPage } | { ok: false; error: 'no_consent' }

export interface SessionModelRow {
  /** Normalized model id, or 'unknown'. */
  model: string
  tokens: Figure<number>
  cost: Figure<number>
  /** Share of the session's estimated cost, 0 to 1; null when the cost is not available. */
  costShare: number | null
}

/** One skill; its cost and tokens include the subagents it started. */
export interface SessionSkillRow {
  /** null is "No skill". */
  skill: string | null
  /** Skill tool calls. A called skill with no attributed responses has no tokens or cost ('no_responses'). */
  calls: number
  tokens: Figure<number>
  cost: Figure<number>
  /** The part of cost from subagents, micro-dollars; null when there is none. */
  subagentCost: number | null
  /** Share of the session's estimated cost, 0 to 1; null when the cost is not available. */
  costShare: number | null
}

/** One subagent run. Its description is read on demand (sessions.subagentDescriptions). */
export interface SessionSubagentRow {
  agentId: string
  type: string | null
  /** Skills its responses belong to; empty is "No skill". */
  skills: string[]
  models: string[]
  tokens: Figure<number>
  cost: Figure<number>
  toolCalls: number
  errored: Figure<number>
}

export interface SessionMcpRow {
  server: string
  calls: number
  errored: Figure<number>
}

/**
 * One row of the Tools table. Each response is in exactly one row: a single tool, "several" (more than one tool), or
 * "none" (no tool call). Rows add up to the session cost. Calls and errors count every call to a tool, including
 * calls made in several-tool responses; they are null for "several" and "none".
 */
export interface ToolCostRow {
  kind: 'tool' | 'several' | 'none'
  /** The tool name; empty for "several" and "none". */
  name: string
  calls: number | null
  errors: Figure<number> | null
  tokens: Figure<number>
  cost: Figure<number>
  /** Share of the session's estimated cost, 0 to 1; null when the cost is not available. */
  costShare: number | null
}

/** Responses that made at least one errored call, each counted once. A slice of the session cost, not extra. */
export interface SpentOnErrors {
  cost: Figure<number>
  tokens: Figure<number>
  /** Share of the session's estimated cost, 0 to 1; null when either is not available. */
  share: number | null
  /** Responses that made an errored call. */
  responses: number
  /** Of those, the ones with no priced cost (left out of the amount). */
  unpriced: number
  /** In turn order; "Session start" (null) first. */
  turns: {
    turnId: string | null
    turnNumber: number | null
    tools: string[]
    cost: Figure<number>
  }[]
}

export interface SessionCompaction {
  occurredAt: string
  trigger: string | null
  tokensBefore: number | null
  tokensAfter: number | null
}

/** The session detail: stored figures and the user's labels, never conversation text. */
export interface SessionDetail {
  sessionId: string
  /** Claude Code's ai-title. The heading shows labels.title when set. */
  importedTitle: string | null
  startedAt: string | null
  endedAt: string | null
  cwd: string | null
  /** The main branch: the one with the most turns. */
  gitBranch: string | null
  /** The last Claude Code version and entrypoint seen. */
  claudeVersion: string | null
  entrypoint: string | null
  labels: SessionLabels
  /** The folder's project name, shown as the default in the project hint. */
  defaultProject: string
  /** When the labels were last saved; null when never edited. */
  labelsUpdatedAt: string | null
  options: {
    projects: LabelOption[]
    tasks: LabelOption[]
    tags: LabelOption[]
    taskTypes: LabelOption[]
  }
  summary: {
    cost: Figure<number> & {
      uncostedMessages: number
      main: Figure<number>
      subagent: Figure<number>
    }
    tokens: {
      input: Figure<number>
      output: Figure<number>
      cacheRead: Figure<number>
      cacheWrite: Figure<number>
      total: Figure<number>
    }
    durationMs: Figure<number>
    /** Sum of turn durations. */
    activeMs: Figure<number>
    turns: Figure<number>
    toolCalls: Figure<number>
    erroredToolCalls: Figure<number>
    linesAdded: Figure<number>
    linesRemoved: Figure<number>
    /** Most expensive first; the totals match the session. */
    models: SessionModelRow[]
    /** Most expensive first, "No skill" last; the totals match the session. Empty when no skill was used. */
    skills: SessionSkillRow[]
    /** Most expensive first. */
    subagents: SessionSubagentRow[]
    /** Most calls first. */
    mcpServers: SessionMcpRow[]
    /** Tool rows most expensive first, then "several", then "none"; the totals match the session. */
    tools: ToolCostRow[]
    spentOnErrors: SpentOnErrors
    /** Distinct files named in tool calls (paths are stored hashed). */
    filesTouched: number
    /** Most turns first. */
    branches: { name: string; turns: number }[]
    compactions: SessionCompaction[]
    /** Part of the output tokens. */
    thinkingTokens: Figure<number>
    /** Tool calls the user rejected. */
    rejectedToolCalls: Figure<number>
    /** Claude Code's own total of time spent in API requests. */
    apiMs: Figure<number>
    /** Most responses first. */
    efforts: { effort: string; responses: number }[]
  }
}

export type SessionDetailResult =
  { ok: true; data: SessionDetail } | { ok: false; error: 'no_consent' | 'not_found' }

/** Description by agent id; null when Claude Code's file is missing or has none. Never stored. */
export type SubagentDescriptionsResult =
  { ok: true; data: Record<string, string | null> } | { ok: false; error: 'no_consent' }

export type SessionUpdateResult =
  { ok: true; data: SessionDetail } | { ok: false; error: 'no_consent' | 'not_found' | 'busy' }

export interface SessionsApi {
  sessions: {
    list: (query: SessionListQuery) => Promise<SessionListResult>
    get: (sessionId: string) => Promise<SessionDetailResult>
    update: (update: LabelUpdate) => Promise<SessionUpdateResult>
    bulkUpdate: (edit: BulkEdit) => Promise<BulkUpdateResult>
    subagentDescriptions: (sessionId: string) => Promise<SubagentDescriptionsResult>
    calls: (query: CallQuery) => Promise<CallsResult>
    turnFigures: (sessionId: string) => Promise<TurnFiguresResult>
  }
}
