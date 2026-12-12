import type { CertaintyLabel, NullReason } from './common'
import type { DashboardRangeInfo } from './dashboard'
import type { ProjectListRequest } from './projects.schema'

// projects:detail (Phase 3) and projects:export (Phase 5) join with their handlers, because every
// contract channel must be registered.
export const projectsChannels = {
  projectsList: 'projects:list'
} as const

export type { ProjectListRequest }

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

export interface ProjectsApi {
  projects: {
    list: (request: ProjectListRequest) => Promise<ProjectListResult>
  }
}
