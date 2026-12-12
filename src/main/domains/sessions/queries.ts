// Read-only Sessions list: filter, sort, search and page over sessions plus their cached session_metrics.
// Pure: takes a better-sqlite3 connection and a time zone. All SQL uses bound parameters; no message text is read.
// NULL means "not available" and always sorts last, never as 0.
import type Database from 'better-sqlite3'
import { sessionListQuerySchema } from '@shared/contract/sessions.schema'
import type { SessionCard, SessionListPage, SessionListQuery } from '@shared/ipc-contract'
import { SESSION_PAGE_SIZE } from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { matchCalledSkills } from '@engine/skill-attribution'
import { projectName } from '@main/domains/dashboard/dashboard'
import { calledSkillRows } from '@main/store/repositories/activity'
import { pageSkills } from '@main/store/repositories/api-messages'
import { allNames, tagNamesFor, taskTypeNamesFor } from '@main/store/repositories/labels'
import type { SessionNameRow } from '@main/store/repositories/labels'
import { knownModelKeys } from '@main/store/repositories/rollups'
import {
  countSessions,
  listSessionRows,
  projectNames,
  unlabelledCwds
} from '@main/store/repositories/session-list'
import type { CwdMatch, SessionListFilter } from '@main/store/repositories/session-list'
import { addDays, defaultTimeZone, localMidnight, parseYmd } from '@main/domains/dashboard/time'

export interface SessionListOptions {
  timeZone?: string
}

/** Returns the validated query, or null for anything else. */
export function parseSessionListQuery(input: unknown): SessionListQuery | null {
  return parseInput(sessionListQuerySchema, input)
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
  const unlabelled = unlabelledCwds(db)
  const projectOf = (cwd: string | null): string => projectName(cwd)
  const projects = [...new Set([...projectNames(db), ...unlabelled.map(projectOf)])].sort((a, b) =>
    a.localeCompare(b)
  )

  /** The unlabelled sessions whose folder's project name passes `test`. */
  const fallbackFor = (test: (name: string) => boolean): CwdMatch => ({
    cwds: unlabelled.filter((c): c is string => c !== null && test(projectOf(c))),
    includeNull: test(projectOf(null))
  })

  const wanted = new Set(q.projects.map((n) => n.toLowerCase()))
  const term = q.search.trim()
  const lower = term.toLowerCase()
  const from = parseYmd(q.from)
  const to = parseYmd(q.to)
  const filter: SessionListFilter = {
    projects:
      q.projects.length > 0
        ? { names: q.projects, fallback: fallbackFor((n) => wanted.has(n.toLowerCase())) }
        : null,
    search:
      term.length > 0
        ? {
            like: `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`,
            projectFallback: fallbackFor((n) => n.toLowerCase().includes(lower))
          }
        : null,
    models: q.models,
    taskTypes: q.taskTypes,
    tags: q.tags,
    tasks: q.tasks,
    rating: q.rating,
    from: from !== null ? new Date(localMidnight(from, tz)).toISOString() : null,
    to: to !== null ? new Date(localMidnight(addDays(to, 1), tz)).toISOString() : null
  }

  const total = countSessions(db, filter)
  const pageCount = Math.max(1, Math.ceil(total / SESSION_PAGE_SIZE))
  const page = Math.min(q.page, pageCount)

  const rows = listSessionRows(
    db,
    filter,
    q.sort,
    SESSION_PAGE_SIZE,
    (page - 1) * SESSION_PAGE_SIZE
  )

  // Skills for this page only: attributed ones, most used first, then called ones with no attributed response.
  const skills = new Map<string, string[]>()
  if (rows.length > 0) {
    const ids = rows.map((r) => r.session_id)
    for (const r of pageSkills(db, ids)) {
      const list = skills.get(r.session_id) ?? []
      list.push(r.skill)
      skills.set(r.session_id, list)
    }
    const called = new Map<string, string[]>()
    for (const r of calledSkillRows(db, ids)) {
      called.set(r.session_id, [...(called.get(r.session_id) ?? []), r.skill_name])
    }
    for (const [id, names] of called) {
      const list = skills.get(id) ?? []
      const matched = matchCalledSkills(names, new Set(list)).values()
      skills.set(id, [...new Set([...list, ...matched])])
    }
  }

  const models = knownModelKeys(db)

  // Task types and tags for this page only, alphabetical.
  const pageIds = rows.map((r) => r.session_id)
  const namesFor = (
    read: (db: Database.Database, ids: string[]) => SessionNameRow[]
  ): Map<string, string[]> => {
    const out = new Map<string, string[]>()
    if (pageIds.length === 0) return out
    for (const r of read(db, pageIds)) {
      const list = out.get(r.session_id) ?? []
      list.push(r.name)
      out.set(r.session_id, list)
    }
    return out
  }
  const typesOf = namesFor(taskTypeNamesFor)
  const tagsOf = namesFor(tagNamesFor)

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
      tasks: allNames(db, 'tasks'),
      tags: allNames(db, 'tags'),
      taskTypes: allNames(db, 'task_types')
    }
  }
}
