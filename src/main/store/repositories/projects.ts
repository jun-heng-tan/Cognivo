import type Database from 'better-sqlite3'
import { SESSION_IDS_IN, idsParam } from './ids'

// Per-project reads for the Overview and the Projects page. A session's project is its label
// (session_labels → projects). A session with no labels row yet comes back with project = NULL and its
// cwd, so the domain can name it after its folder, as Sessions does. Every grouping query shares the
// fragments below, so they all group the same way.

const KEY = `p.name AS project, CASE WHEN l.session_id IS NULL THEN s.cwd END AS cwd`
const LABEL_JOIN = `LEFT JOIN session_labels l ON l.session_id = s.session_id
  LEFT JOIN projects p ON p.project_id = l.project_id`
const ROLLUP_JOIN = `FROM usage_rollup u JOIN sessions s ON s.session_id = u.session_id ${LABEL_JOIN}`
const GROUP = `GROUP BY l.project_id, CASE WHEN l.session_id IS NULL THEN s.cwd END`
const IN_RANGE = `u.hour_start >= @lo AND u.hour_start <= @hi`

/** A project key: the label, or (label NULL) the folder of an unlabelled session. */
export interface ProjectKeyRow {
  project: string | null
  cwd: string | null
}

export interface ProjectUsageRow extends ProjectKeyRow {
  n: number
  sessions: number
  cost: number | null
  unpriced: number
  incomplete: number
  ti: number | null
  tout: number | null
  tcr: number | null
  tcc: number | null
}

/** Rollup rows, sessions, priced cost, unpriced/incomplete counts and tokens per project in [lo, hi]. */
export const projectUsage = (
  db: Database.Database,
  p: { lo: string; hi: string }
): ProjectUsageRow[] =>
  db
    .prepare(
      `SELECT ${KEY}, COUNT(*) AS n, COUNT(DISTINCT u.session_id) AS sessions,
              SUM(u.cost_micro_usd) AS cost,
              COALESCE(SUM(u.unpriced_count), 0) AS unpriced,
              COALESCE(SUM(u.incomplete_count), 0) AS incomplete,
              SUM(u.input_tokens) AS ti, SUM(u.output_tokens) AS tout,
              SUM(u.cache_read_tokens) AS tcr, SUM(u.cache_creation_tokens) AS tcc
       ${ROLLUP_JOIN} WHERE ${IN_RANGE} ${GROUP}`
    )
    .all(p) as ProjectUsageRow[]

export interface ProjectHourRow extends ProjectKeyRow {
  h: string
}

/** Each (project, rollup hour) with usage in [lo, hi], once. */
export const projectHours = (
  db: Database.Database,
  p: { lo: string; hi: string }
): ProjectHourRow[] =>
  db
    .prepare(`SELECT DISTINCT ${KEY}, u.hour_start AS h ${ROLLUP_JOIN} WHERE ${IN_RANGE}`)
    .all(p) as ProjectHourRow[]

export interface ProjectRatingRow extends ProjectKeyRow {
  /** Sessions with usage in the range. */
  of: number
  rated: number
  ratingSum: number | null
}

/** Rating counts per project over the sessions with usage in [lo, hi], one count per session. */
export const projectRatings = (
  db: Database.Database,
  p: { lo: string; hi: string }
): ProjectRatingRow[] =>
  db
    .prepare(
      `SELECT ${KEY}, COUNT(*) AS of, COUNT(l.rating) AS rated, SUM(l.rating) AS ratingSum
       FROM (SELECT DISTINCT u.session_id FROM usage_rollup u WHERE ${IN_RANGE}) r
       JOIN sessions s ON s.session_id = r.session_id ${LABEL_JOIN} ${GROUP}`
    )
    .all(p) as ProjectRatingRow[]

export interface ProjectLastActivityRow extends ProjectKeyRow {
  /** Earliest session start, else rollup hour. */
  first: string
  last: string
}

/**
 * First and latest activity per project over sessions with usage, any time: the session start (first) or end
 * (last), else the rollup hour.
 */
export const projectLastActivity = (db: Database.Database): ProjectLastActivityRow[] =>
  db
    .prepare(
      `SELECT ${KEY}, MIN(COALESCE(s.started_at, u.hour_start)) AS first,
              MAX(COALESCE(s.ended_at, u.hour_start)) AS last ${ROLLUP_JOIN} ${GROUP}`
    )
    .all() as ProjectLastActivityRow[]

export interface ProjectCatalogRow {
  name: string
  /** Sessions labelled with this project. */
  sessions: number
  /** 1 when one of those sessions has no known folder. */
  nullCwd: 0 | 1
}

/** Every project name with its labelled session count and whether one has no folder. */
export const projectCatalog = (db: Database.Database): ProjectCatalogRow[] =>
  db
    .prepare(
      `SELECT p.name AS name, COUNT(l.session_id) AS sessions,
              COALESCE(MAX(s.cwd IS NULL AND s.session_id IS NOT NULL), 0) AS nullCwd
       FROM projects p
       LEFT JOIN session_labels l ON l.project_id = p.project_id
       LEFT JOIN sessions s ON s.session_id = l.session_id
       GROUP BY p.project_id`
    )
    .all() as ProjectCatalogRow[]

export interface ProjectSessionKeyRow extends ProjectKeyRow {
  session_id: string
}

/** Every stored session with its project key, decided exactly as in the grouping queries above. */
export const projectSessionKeys = (db: Database.Database): ProjectSessionKeyRow[] =>
  db
    .prepare(`SELECT s.session_id, ${KEY} FROM sessions s ${LABEL_JOIN}`)
    .all() as ProjectSessionKeyRow[]

export interface ProjectSessionFactRow {
  session_id: string
  /** The user's title, else the imported one. */
  title: string | null
  started_at: string | null
  task: string | null
  rating: number | null
  /** Whole-session cost from session_metrics (not limited to a range). */
  cost: number | null
  api_ms: number | null
  lines_added: number | null
  lines_removed: number | null
}

/** Labels and stored measures of the given sessions. */
export const projectSessionFacts = (
  db: Database.Database,
  sessionIds: readonly string[]
): ProjectSessionFactRow[] =>
  db
    .prepare(
      `SELECT s.session_id, COALESCE(l.title_override, s.title) AS title, s.started_at, t.name AS task,
              l.rating, m.cost_micro_usd AS cost, s.measured_api_duration_ms AS api_ms,
              s.measured_lines_added AS lines_added, s.measured_lines_removed AS lines_removed
       FROM sessions s
       LEFT JOIN session_metrics m ON m.session_id = s.session_id
       LEFT JOIN session_labels l ON l.session_id = s.session_id
       LEFT JOIN tasks t ON t.task_id = l.task_id
       WHERE s.session_id IN (${SESSION_IDS_IN})`
    )
    .all({ ids: idsParam(sessionIds) }) as ProjectSessionFactRow[]

export interface ProjectRollupRow {
  session_id: string
  h: string
  model: string
  cost: number | null
  unpriced: number
  incomplete: number
  ti: number | null
  tout: number | null
  tcr: number | null
  tcc: number | null
}

/** The rollup rows of the given sessions in [lo, hi] by hour_start (the bound rule of projectUsage). */
export const projectRollupRows = (
  db: Database.Database,
  p: { ids: readonly string[]; lo: string; hi: string }
): ProjectRollupRow[] =>
  db
    .prepare(
      `SELECT u.session_id, u.hour_start AS h, u.model_key AS model, u.cost_micro_usd AS cost,
              u.unpriced_count AS unpriced, u.incomplete_count AS incomplete,
              u.input_tokens AS ti, u.output_tokens AS tout,
              u.cache_read_tokens AS tcr, u.cache_creation_tokens AS tcc
       FROM usage_rollup u WHERE u.session_id IN (${SESSION_IDS_IN}) AND ${IN_RANGE}`
    )
    .all({ ids: idsParam(p.ids), lo: p.lo, hi: p.hi }) as ProjectRollupRow[]
