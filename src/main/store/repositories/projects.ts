import type Database from 'better-sqlite3'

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
  last: string
}

/** Latest activity per project over sessions with usage, any time: the session end, else the rollup hour. */
export const projectLastActivity = (db: Database.Database): ProjectLastActivityRow[] =>
  db
    .prepare(
      `SELECT ${KEY}, MAX(COALESCE(s.ended_at, u.hour_start)) AS last ${ROLLUP_JOIN} ${GROUP}`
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
