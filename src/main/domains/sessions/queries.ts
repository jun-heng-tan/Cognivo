// Read-only Sessions list: filter, sort, search and page over sessions plus their cached session_metrics.
// Pure: takes a better-sqlite3 connection and a time zone. All SQL uses bound parameters; no message text is read.
// NULL means "not available" and always sorts last, never as 0.
import type Database from 'better-sqlite3'
import type {
  SessionCard,
  SessionListPage,
  SessionListQuery,
  RatingFilter,
  SessionSort
} from '@shared/ipc-contract'
import { SESSION_PAGE_SIZE, SESSION_SORTS } from '@shared/ipc-contract'
import { matchCalledSkills } from '@engine/skill-attribution'
import { projectName } from '@main/domains/dashboard/dashboard'
import {
  addDays,
  dayDiff,
  defaultTimeZone,
  localMidnight,
  parseYmd
} from '@main/domains/dashboard/time'

const MAX_SEARCH = 200
const MAX_VALUES = 50
const MAX_VALUE_LENGTH = 200

export interface SessionListOptions {
  timeZone?: string
}

function stringList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MAX_VALUES) return null
  if (!v.every((s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_VALUE_LENGTH))
    return null
  return [...new Set(v as string[])]
}

const isScore = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5

/** The rating filter, or undefined when it is invalid. */
function ratingFilter(v: unknown): RatingFilter | undefined {
  if (v === null || v === 'not_rated') return v
  if (typeof v !== 'object') return undefined
  const { min, max } = v as Record<string, unknown>
  return isScore(min) && isScore(max) && min <= max ? { min, max } : undefined
}

/** Returns the validated query, or null for anything else. */
export function parseSessionListQuery(input: unknown): SessionListQuery | null {
  if (typeof input !== 'object' || input === null) return null
  const { page, sort, search, projects, models, taskTypes, tasks, tags, rating, from, to } =
    input as Record<string, unknown>
  if (typeof page !== 'number' || !Number.isSafeInteger(page) || page < 1) return null
  if (typeof sort !== 'string' || !(SESSION_SORTS as readonly string[]).includes(sort)) return null
  if (typeof search !== 'string' || search.length > MAX_SEARCH) return null
  const p = stringList(projects)
  const m = stringList(models)
  const k = stringList(taskTypes)
  const j = stringList(tasks)
  const g = stringList(tags)
  if (p === null || m === null || k === null || j === null || g === null) return null
  const r = ratingFilter(rating)
  if (r === undefined) return null
  const f = from === null ? null : parseYmd(from)
  const t = to === null ? null : parseYmd(to)
  if ((from !== null && f === null) || (to !== null && t === null)) return null
  if (f !== null && t !== null && dayDiff(f, t) < 0) return null
  return {
    page,
    sort: sort as SessionSort,
    search,
    projects: p,
    models: m,
    taskTypes: k,
    tasks: j,
    tags: g,
    rating: r,
    from: from as string | null,
    to: to as string | null
  }
}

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

/** `cwd IN (…)`, plus `cwd IS NULL` when "Unknown" applies; a clause that matches nothing when neither does. */
function cwdClause(cwds: string[], includeNull: boolean, params: unknown[]): string {
  const parts: string[] = []
  if (cwds.length > 0) {
    parts.push(`s.cwd IN (${placeholders(cwds.length)})`)
    params.push(...cwds)
  }
  if (includeNull) parts.push('s.cwd IS NULL')
  return parts.length > 0 ? `(${parts.join(' OR ')})` : '0'
}

interface Row {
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

export function durationOf(start: string | null, end: string | null): SessionCard['durationMs'] {
  const s = start === null ? NaN : Date.parse(start)
  const e = end === null ? NaN : Date.parse(end)
  if (Number.isNaN(s) || Number.isNaN(e) || e < s)
    return { value: null, label: 'measured', reason: 'missing_times' }
  return { value: e - s, label: 'measured' }
}

export function listSessions(
  db: Database.Database,
  q: SessionListQuery,
  opts: SessionListOptions = {}
): SessionListPage {
  const tz = opts.timeZone ?? defaultTimeZone()

  // The project is the user's label (created from the folder name after import). A session without labels
  // yet falls back to its folder name: resolve those names to the cwds that carry them.
  const unlabelledCwds = (
    db
      .prepare(
        `SELECT DISTINCT s.cwd FROM sessions s
         WHERE NOT EXISTS (SELECT 1 FROM session_labels l WHERE l.session_id = s.session_id)`
      )
      .all() as { cwd: string | null }[]
  ).map((r) => r.cwd)
  const projectOf = (cwd: string | null): string => projectName(cwd)
  const labelled = (db.prepare('SELECT name FROM projects').all() as { name: string }[]).map(
    (r) => r.name
  )
  const projects = [...new Set([...labelled, ...unlabelledCwds.map(projectOf)])].sort((a, b) =>
    a.localeCompare(b)
  )

  const where: string[] = []
  const params: unknown[] = []

  /** Sessions whose project name passes `test`; `labelSql` matches the labelled ones. */
  const projectClause = (
    labelSql: string,
    labelParams: unknown[],
    test: (name: string) => boolean,
    out: unknown[]
  ): string => {
    const hits = unlabelledCwds.filter((c): c is string => c !== null && test(projectOf(c)))
    out.push(...labelParams)
    const fallback = cwdClause(hits, test(projectOf(null)), out)
    return `(${labelSql} OR (l.session_id IS NULL AND ${fallback}))`
  }

  if (q.projects.length > 0) {
    const wanted = new Set(q.projects.map((n) => n.toLowerCase()))
    where.push(
      projectClause(
        `p.name COLLATE NOCASE IN (${placeholders(q.projects.length)})`,
        q.projects,
        (n) => wanted.has(n.toLowerCase()),
        params
      )
    )
  }

  const term = q.search.trim()
  if (term.length > 0) {
    const lower = term.toLowerCase()
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
    const projectParams: unknown[] = []
    const projectMatch = projectClause(
      "p.name LIKE ? ESCAPE '\\'",
      [like],
      (n) => n.toLowerCase().includes(lower),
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

  if (q.models.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM usage_rollup u WHERE u.session_id = s.session_id
               AND u.model_key IN (${placeholders(q.models.length)}))`
    )
    params.push(...q.models)
  }

  if (q.taskTypes.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM session_task_types x JOIN task_types k ON k.task_type_id = x.task_type_id
               WHERE x.session_id = s.session_id
                 AND k.name COLLATE NOCASE IN (${placeholders(q.taskTypes.length)}))`
    )
    params.push(...q.taskTypes)
  }
  if (q.tags.length > 0) {
    where.push(
      `EXISTS (SELECT 1 FROM session_tags x JOIN tags g ON g.tag_id = x.tag_id
               WHERE x.session_id = s.session_id
                 AND g.name COLLATE NOCASE IN (${placeholders(q.tags.length)}))`
    )
    params.push(...q.tags)
  }
  if (q.tasks.length > 0) {
    where.push(`t.name COLLATE NOCASE IN (${placeholders(q.tasks.length)})`)
    params.push(...q.tasks)
  }
  if (q.rating === 'not_rated') {
    where.push('l.rating IS NULL')
  } else if (q.rating !== null) {
    where.push('l.rating BETWEEN ? AND ?')
    params.push(q.rating.min, q.rating.max)
  }

  const from = parseYmd(q.from)
  const to = parseYmd(q.to)
  if (from !== null) {
    where.push('s.started_at >= ?')
    params.push(new Date(localMidnight(from, tz)).toISOString())
  }
  if (to !== null) {
    where.push('s.started_at < ?')
    params.push(new Date(localMidnight(addDays(to, 1), tz)).toISOString())
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''
  const fromSql = `FROM sessions s
    LEFT JOIN session_metrics m ON m.session_id = s.session_id
    LEFT JOIN session_labels l ON l.session_id = s.session_id
    LEFT JOIN projects p ON p.project_id = l.project_id
    LEFT JOIN tasks t ON t.task_id = l.task_id
    ${whereSql}`

  const total = (db.prepare(`SELECT COUNT(*) AS n ${fromSql}`).get(...params) as { n: number }).n
  const pageCount = Math.max(1, Math.ceil(total / SESSION_PAGE_SIZE))
  const page = Math.min(q.page, pageCount)
  const key = SORT_EXPR[q.sort]

  const rows = db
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
    .all(...params, SESSION_PAGE_SIZE, (page - 1) * SESSION_PAGE_SIZE) as Row[]

  // Skills for this page only: attributed ones, most used first, then called ones with no attributed response.
  const skills = new Map<string, string[]>()
  if (rows.length > 0) {
    for (const r of db
      .prepare(
        `SELECT session_id, skill FROM api_messages
         WHERE session_id IN (${placeholders(rows.length)}) AND skill IS NOT NULL
         GROUP BY session_id, skill ORDER BY session_id, COUNT(*) DESC, skill`
      )
      .all(...rows.map((r) => r.session_id)) as { session_id: string; skill: string }[]) {
      const list = skills.get(r.session_id) ?? []
      list.push(r.skill)
      skills.set(r.session_id, list)
    }
    const called = new Map<string, string[]>()
    for (const r of db
      .prepare(
        `SELECT session_id, skill_name FROM tool_events
         WHERE session_id IN (${placeholders(rows.length)}) AND skill_name IS NOT NULL
         GROUP BY session_id, skill_name ORDER BY session_id, COUNT(*) DESC, skill_name`
      )
      .all(...rows.map((r) => r.session_id)) as { session_id: string; skill_name: string }[]) {
      called.set(r.session_id, [...(called.get(r.session_id) ?? []), r.skill_name])
    }
    for (const [id, names] of called) {
      const list = skills.get(id) ?? []
      const matched = matchCalledSkills(names, new Set(list)).values()
      skills.set(id, [...new Set([...list, ...matched])])
    }
  }

  const models = (
    db
      .prepare(
        "SELECT DISTINCT model_key FROM usage_rollup WHERE model_key <> 'unknown' ORDER BY model_key"
      )
      .all() as { model_key: string }[]
  ).map((r) => r.model_key)

  // Task types and tags for this page only, alphabetical.
  const pageIds = rows.map((r) => r.session_id)
  const namesFor = (sql: string): Map<string, string[]> => {
    const out = new Map<string, string[]>()
    if (pageIds.length === 0) return out
    for (const r of db.prepare(sql).all(...pageIds) as { session_id: string; name: string }[]) {
      const list = out.get(r.session_id) ?? []
      list.push(r.name)
      out.set(r.session_id, list)
    }
    return out
  }
  const typesOf = namesFor(
    `SELECT x.session_id, k.name FROM session_task_types x JOIN task_types k ON k.task_type_id = x.task_type_id
     WHERE x.session_id IN (${placeholders(pageIds.length)}) ORDER BY k.name COLLATE NOCASE`
  )
  const tagsOf = namesFor(
    `SELECT x.session_id, g.name FROM session_tags x JOIN tags g ON g.tag_id = x.tag_id
     WHERE x.session_id IN (${placeholders(pageIds.length)}) ORDER BY g.name COLLATE NOCASE`
  )
  const allNames = (table: string): string[] =>
    (
      db.prepare(`SELECT name FROM ${table} ORDER BY name COLLATE NOCASE`).all() as {
        name: string
      }[]
    ).map((r) => r.name)

  const items: SessionCard[] = rows.map((r) => {
    const computed = r.has_metrics === 1
    return {
      sessionId: r.session_id,
      title: r.title,
      startedAt: r.started_at,
      durationMs: durationOf(r.started_at, r.ended_at),
      project: r.project ?? projectOf(r.cwd),
      cost: {
        value: r.cost,
        label: 'estimated',
        uncostedMessages: r.uncosted ?? 0,
        ...(r.cost === null
          ? { reason: computed ? (r.cost_reason ?? 'pricing_unavailable') : 'not_computed' }
          : {})
      },
      totalTokens: {
        value: r.tokens,
        label: 'measured',
        ...(r.tokens === null ? { reason: computed ? 'incomplete' : 'not_computed' } : {})
      },
      erroredToolCalls: {
        value: r.errs,
        label: 'measured',
        ...(r.errs === null
          ? { reason: computed ? (r.errs_reason ?? 'no_error_data') : 'not_computed' }
          : {})
      },
      skills: skills.get(r.session_id) ?? [],
      rating: r.rating,
      task: r.task,
      taskTypes: typesOf.get(r.session_id) ?? [],
      tags: tagsOf.get(r.session_id) ?? [],
      gitBranch: r.git_branch
    }
  })

  return {
    items,
    total,
    page,
    pageCount,
    pageSize: SESSION_PAGE_SIZE,
    options: {
      projects,
      models,
      tasks: allNames('tasks'),
      tags: allNames('tags'),
      taskTypes: allNames('task_types')
    }
  }
}
