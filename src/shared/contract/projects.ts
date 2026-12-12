import type { CertaintyLabel, Figure, NullReason } from './common'
import type { DashboardRangeInfo } from './dashboard'
import type {
  ProjectDetailRequest,
  ProjectExportRequest,
  ProjectListRequest
} from './projects.schema'

export const projectsChannels = {
  projectsList: 'projects:list',
  projectsDetail: 'projects:detail',
  projectsExport: 'projects:export'
} as const

export type { ProjectDetailRequest, ProjectExportRequest, ProjectListRequest }

/** 'unknown': named "Unknown" and has a session with no folder. 'unused': no sessions (kept in Labels). */
export type ProjectKind = 'normal' | 'unknown' | 'unused'

/** Why the change against the previous period is hidden. */
export type ProjectChangeReason = 'all_time' | 'no_previous' | 'partial'

/** Estimated cost at API list prices, summed from the usage rollup (integer micro-dollars). */
export interface ProjectCost {
  /** Priced and fallback messages only. Null when none is priced; never a silent 0. */
  microUsd: number | null
  label: CertaintyLabel
  /** Why microUsd is null, or why it is partial (unpriced first, then incomplete). Absent when complete. */
  reason?: NullReason
  /** Messages whose model has no price; not in microUsd. */
  unpricedCount: number
  /** Messages missing a token count; not in microUsd. */
  incompleteCount: number
}

export interface ProjectChange {
  /** (current − previous) / previous as a fraction (0.23 = +23%). Null when hidden. */
  value: number | null
  /** The previous period's priced cost; null for All history or when nothing was priced. */
  previousMicroUsd: number | null
  /** Why value is hidden; absent when it has a value. */
  reason?: ProjectChangeReason
}

export interface ProjectRating {
  /** Mean of rated sessions only; null when none is rated. */
  avg: number | null
  rated: number
  /** Sessions with usage in the range. */
  of: number
}

/** One list row. Every usage field is null when the project has no usage in the range (dashes). */
export interface ProjectRow {
  name: string
  kind: ProjectKind
  cost: ProjectCost | null
  change: ProjectChange | null
  /** Input + output + cache read + cache write; also null when one of those kinds is unknown. */
  tokens: number | null
  /** Sessions with usage in the range. */
  sessions: number | null
  /** Local-time days (range.timeZone) with usage in the range. */
  activeDays: number | null
  /** Most recent activity of the project, whatever the range (ISO). Null when it never had usage. */
  lastActivity: string | null
  rating: ProjectRating | null
}

export interface ProjectListPage {
  range: DashboardRangeInfo
  /** False when no session is stored at all. */
  hasSessions: boolean
  /** Cost highest first (null cost next, no usage last), then name. The renderer re-sorts. */
  rows: ProjectRow[]
}

export type ProjectListResult =
  { ok: true; data: ProjectListPage } | { ok: false; error: 'no_consent' }

/** Token sums by kind; a kind is null when no row has it. total is null when any kind is null (OD6). */
export interface ProjectTokens {
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheWrite: number | null
  total: number | null
}

/** PD11: errored ÷ tool calls with a known outcome, in the range, this project only (the Overview rule). */
export interface ProjectErrorRate {
  /** 0 to 1; null when there is no call with a known outcome. */
  value: number | null
  toolCalls: number
  errored: number
  reason?: 'no_tool_calls'
}

/** PD12: cost per unit over sessions started in the range that have both the cost and the measure. */
export interface ProjectUnitCost {
  /** Integer micro-dollars per active hour / per 100 lines; null when the measure is missing or sums to 0. */
  microUsd: number | null
  /** Sessions counted. */
  sessions: number
  reason?: 'no_measure'
}

export interface ProjectHeadline {
  cost: ProjectCost
  change: ProjectChange
  tokens: ProjectTokens
  /** Sessions with usage in the range. */
  sessions: number
  /** Local days (range.timeZone) with usage in the range. */
  activeDays: number
  /** cost.microUsd ÷ sessions, rounded; null when cost is null. Partial when cost is partial. */
  avgCostPerSession: number | null
  rating: ProjectRating
  errorRate: ProjectErrorRate
  /** cache read ÷ (input + cache read + cache write); null when one of them is null or the sum is 0. */
  cacheHitRate: number | null
  costPerActiveHour: ProjectUnitCost
  costPer100Lines: ProjectUnitCost
}

/** One cost bucket (hour, local day or local week start), split by model. */
export interface ProjectCostBucket {
  bucketStart: string
  /** Priced cost in the bucket; null when nothing in it is priced (as Overview points). */
  microUsd: number | null
  /** Aligned with ProjectDetail.costSeries.models; null when that model has no priced cost here. */
  byModel: (number | null)[]
}

export interface ProjectModelRow {
  /** Normalized model id, or 'unknown'. */
  model: string
  cost: ProjectCost
  /** Share of the project's priced cost, 0 to 1; null when either is null or the total is 0. */
  share: number | null
  tokens: ProjectTokens
  cacheHitRate: number | null
  /** cost.microUsd × 1e6 ÷ tokens.total (micro-dollars per million tokens); null when either is null or 0 tokens. */
  microUsdPerMTokens: number | null
}

/** A task, task type or tag row. name null is the "None" row. */
export interface ProjectBreakdownRow {
  name: string | null
  sessions: number
  /** In-range rollup cost of those sessions (PD10). */
  cost: ProjectCost
  tokens: number | null
  rating: ProjectRating
}

/** A session of the project with its in-range figures (PD10). No conversation text. */
export interface ProjectSessionRow {
  sessionId: string
  /** The user's title, else Claude Code's ai-title (as SessionCard.title). */
  title: string | null
  startedAt: string | null
  task: string | null
  taskTypes: string[]
  tags: string[]
  rating: number | null
  cost: ProjectCost
  tokens: number | null
  /** In-range tokens by kind (same rollup as tokens); used by the CSV export. */
  tokensByKind: ProjectTokens
}

export interface ProjectSkillRow {
  skill: string
  /** Skill tool calls in the range, merged with matchCalledSkills per session. */
  uses: number
  /** Sessions in the range that called or were attributed the skill. */
  sessions: number
  /** Attributed cost of in-range responses (Sessions §7.5); null with 'no_responses' when none is attributed. */
  cost: Figure<number>
}

export interface ProjectSubagentRow {
  /** agent_type; null when unknown. */
  type: string | null
  /** Runs with at least one response in the range. */
  runs: number
}

export interface ProjectDetail {
  name: string
  kind: ProjectKind
  range: DashboardRangeInfo
  /** Earliest / latest activity whatever the range (ISO); null when the project never had usage. */
  firstActivity: string | null
  lastActivity: string | null
  /** Null when the project has no usage in the range (dashes); the sections are then empty. */
  headline: ProjectHeadline | null
  /** models: priced cost highest first. Buckets cover the whole range (nulls without usage). */
  costSeries: { models: string[]; buckets: ProjectCostBucket[] }
  /** Cost highest first, null cost last, then name. */
  byModel: ProjectModelRow[]
  /** Cost highest first, None last. Rows add up to the headline (one task per session). */
  byTask: ProjectBreakdownRow[]
  /** A session counts in each of its values, so rows can add up to more than the headline. */
  byTaskType: ProjectBreakdownRow[]
  byTag: ProjectBreakdownRow[]
  /** Top 5 by in-range cost, null cost last. */
  topSessions: ProjectSessionRow[]
  /** Top 5 by uses, then cost, then name. */
  skills: ProjectSkillRow[]
  /** Runs highest first, then type. */
  subagents: ProjectSubagentRow[]
  /** Every session with usage in the range, newest start first. */
  sessions: ProjectSessionRow[]
}

export type ProjectDetailResult =
  { ok: true; data: ProjectDetail } | { ok: false; error: 'no_consent' | 'not_found' }

/** projects:export. A write failure rejects with the fixed message 'Export failed'. */
export type ProjectExportResult =
  | { ok: true; status: 'saved'; path: string }
  | { ok: true; status: 'cancelled' }
  | { ok: false; error: 'no_consent' | 'not_found' }

export interface ProjectsApi {
  projects: {
    list: (request: ProjectListRequest) => Promise<ProjectListResult>
    detail: (request: ProjectDetailRequest) => Promise<ProjectDetailResult>
    /** Builds the CSV in main, asks where to save it, and writes it (PD14). */
    export: (request: ProjectExportRequest) => Promise<ProjectExportResult>
  }
}
