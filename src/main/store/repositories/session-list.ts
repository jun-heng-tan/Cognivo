import type Database from 'better-sqlite3'
import type { SessionSort } from '@shared/ipc-contract'

const TOTAL_TOKENS =
  '(m.total_input_tokens + m.total_output_tokens + m.total_cache_read_tokens + m.total_cache_creation_tokens)'

const SORT_EXPR: Record<SessionSort, string> = {
  start: 's.started_at',
  cost: 'm.cost_micro_usd',
  tokens: TOTAL_TOKENS,
  errors: 'm.error_count',
  rating: 'l.rating'
}

const placeholders = (n: number): string => Array.from({ length: n }, () => '?').join(', ')

/** Sessions without labels that fall back to their folder: the folders to match, and whether "Unknown" applies. */
export interface CwdMatch {
  cwds: string[]
  includeNull: boolean
}

export interface SessionListFilter {
  /** Project label names; `projectFallback` matches the unlabelled sessions of those projects. */
  projects: { names: string[]; fallback: CwdMatch } | null
  /** Text search; `like` is the escaped `%term%` pattern and `projectFallback` the folder match for the term. */
  search: { like: string; projectFallback: CwdMatch } | null
  models: string[]
  taskTypes: string[]
  tags: string[]
  tasks: string[]
  rating: 'not_rated' | { min: number; max: number } | null
  /** ISO bounds on started_at: at or after `from`, before `to`. */
  from: string | null
  to: string | null
}

/** `cwd IN (…)`, plus `cwd IS NULL` when "Unknown" applies; a clause that matches nothing when neither does. */
function cwdClause(match: CwdMatch, params: unknown[]): string {
  const parts: string[] = []
  if (match.cwds.length > 0) {
    parts.push(`s.cwd IN (${placeholders(match.cwds.length)})`)
    params.push(...match.cwds)
  }
  if (match.includeNull) parts.push('s.cwd IS NULL')
  return parts.length > 0 ? `(${parts.join(' OR ')})` : '0'
}

/** Sessions whose project label matches `labelSql`, or that have no label and whose folder matches. */
const projectClause = (
  labelSql: string,
  labelParams: unknown[],
  fallback: CwdMatch,
  out: unknown[]
): string => {
  out.push(...labelParams)
  const fb = cwdClause(fallback, out)
  return `(${labelSql} OR (l.session_id IS NULL AND ${fb}))`
}

/** The FROM and WHERE of the list, with the bound parameters in clause order. */
function fromClause(f: SessionListFilter): { sql: string; params: unknown[] } {
  const where: string[] = []
  const params: unknown[] = []

  if (f.projects !== null) {
    where.push(
      projectClause(
        `p.name COLLATE NOCASE IN (${placeholders(f.projects.names.length)})`,
        f.projects.names,
        f.projects.fallback,
        params
      )
    )
  }

  if (f.search !== null) {
    const { like } = f.search
    const projectParams: unknown[] = []
    const projectMatch = projectClause(
      "p.name LIKE ? ESCAPE '\\'",
      [like],
      f.search.projectFallback,
      projectParams
    )
    where.push(
      `(COALESCE(l.title_override, s.title) LIKE ? ESCAPE '\\' OR ${projectMatch}
        OR t.name LIKE ? ESCAPE '\\' OR l.rating_note LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM session_tags x JOIN tags g ON g.tag_id = x.tag_id
                   WHERE x.session_id = s.session_id AND g.name LIKE ? ESCAPE '\\'))`
    )
    params.push(like, ...projectParams, like, like, like)
  }

  if (f.models.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM usage_rollup u WHERE u.session_id = s.session_id
               AND u.model_key IN (${placeholders(f.models.length)}))`
    )
    params.push(...f.models)
  }

  if (f.taskTypes.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM session_task_types x JOIN task_types k ON k.task_type_id = x.task_type_id
               WHERE x.session_id = s.session_id
                 AND k.name COLLATE NOCASE IN (${placeholders(f.taskTypes.length)}))`
    )
    params.push(...f.taskTypes)
  }
  if (f.tags.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM session_tags x JOIN tags g ON g.tag_id = x.tag_id
               WHERE x.session_id = s.session_id
                 AND g.name COLLATE NOCASE IN (${placeholders(f.tags.length)}))`
    )
    params.push(...f.tags)
  }
  if (f.tasks.length > 0) {
    where.push(`t.name COLLATE NOCASE IN (${placeholders(f.tasks.length)})`)
    params.push(...f.tasks)
  }
  if (f.rating === 'not_rated') {
    where.push('l.rating IS NULL')
  } else if (f.rating !== null) {
    where.push('l.rating BETWEEN ? AND ?')
    params.push(f.rating.min, f.rating.max)
  }

  if (f.from !== null) {
    where.push('s.started_at >= ?')
    params.push(f.from)
  }
  if (f.to !== null) {
    where.push('s.started_at < ?')
    params.push(f.to)
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const sql = `FROM sessions s
    LEFT JOIN session_metrics m ON m.session_id = s.session_id
    LEFT JOIN session_labels l ON l.session_id = s.session_id
    LEFT JOIN projects p ON p.project_id = l.project_id
    LEFT JOIN tasks t ON t.task_id = l.task_id
    ${whereSql}`
  return { sql, params }
}

/** The folders of sessions that have no labels yet (null when a session has no folder). */
export const unlabelledCwds = (db: Database.Database): (string | null)[] =>
  (
    db
      .prepare(
        `SELECT DISTINCT s.cwd FROM sessions s
         WHERE NOT EXISTS (SELECT 1 FROM session_labels l WHERE l.session_id = s.session_id)`
      )
      .all() as { cwd: string | null }[]
  ).map((r) => r.cwd)

/** The names of all projects. */
export const projectNames = (db: Database.Database): string[] =>
  (db.prepare('SELECT name FROM projects').all() as { name: string }[]).map((r) => r.name)

/** How many sessions pass the filter. */
export const countSessions = (db: Database.Database, filter: SessionListFilter): number => {
  const { sql, params } = fromClause(filter)
  return (db.prepare(`SELECT COUNT(*) AS n ${sql}`).get(...params) as { n: number }).n
}

export interface SessionListRow {
  session_id: string
  title: string | null
  cwd: string | null
  project: string | null
  rating: number | null
  task: string | null
  git_branch: string | null
  started_at: string | null
  ended_at: string | null
  has_metrics: number | null
  cost: number | null
  cost_reason: string | null
  uncosted: number | null
  tokens: number | null
  errs: number | null
  errs_reason: string | null
}

/** One page of the list, sorted with NULLs last. */
export const listSessionRows = (
  db: Database.Database,
  filter: SessionListFilter,
  sort: SessionSort,
  limit: number,
  offset: number
): SessionListRow[] => {
  const { sql: fromSql, params } = fromClause(filter)
  const key = SORT_EXPR[sort]
  return db
    .prepare(
      `SELECT s.session_id, COALESCE(l.title_override, s.title) AS title, s.cwd, p.name AS project,
              l.rating, t.name AS task,
              COALESCE((SELECT u.git_branch FROM turns u
                        WHERE u.session_id = s.session_id AND u.git_branch IS NOT NULL
                        GROUP BY u.git_branch ORDER BY COUNT(*) DESC, MAX(u.prompted_at) DESC LIMIT 1),
                       s.git_branch) AS git_branch, s.started_at, s.ended_at,
              m.session_id IS NOT NULL AS has_metrics,
              m.cost_micro_usd AS cost, m.cost_reason, m.uncosted_message_count AS uncosted,
              ${TOTAL_TOKENS} AS tokens, m.error_count AS errs, m.error_count_reason AS errs_reason
       ${fromSql}
       ORDER BY ${key} IS NULL, ${key} DESC, s.started_at IS NULL, s.started_at DESC, s.session_id
       LIMIT ? OFFSET ?`
    )
    .all(...params, limit, offset) as SessionListRow[]
}
