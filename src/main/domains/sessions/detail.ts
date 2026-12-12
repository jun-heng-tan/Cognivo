// Read-only session detail: the user's labels, the names they can pick from, and the Overview summary.
// Pure: takes a better-sqlite3 connection. Stored figures only; no message text is read.
// NULL means "not available" with a reason, never 0.
import type Database from 'better-sqlite3'
import type { Figure, LabelOption, SessionDetail, SessionModelRow } from '@shared/ipc-contract'
import { costReason, projectName } from '@main/domains/dashboard/dashboard'
import { durationOf } from './queries'
import { loadSessionFacts } from './calls'
import { sessionExtras } from './summary'

interface SessionRow {
  session_id: string
  title: string | null
  cwd: string | null
  git_branch: string | null
  entrypoint: string | null
  claude_version: string | null
  api_ms: number | null
  started_at: string | null
  ended_at: string | null
  lines_added: number | null
  lines_removed: number | null
  has_metrics: number
  tin: number | null
  tout: number | null
  tcr: number | null
  tcc: number | null
  cost: number | null
  sub_cost: number | null
  cost_reason: string | null
  uncosted: number | null
  errs: number | null
  errs_reason: string | null
  title_override: string | null
  project: string | null
  task: string | null
  rating: number | null
  rating_note: string | null
  updated_at: string | null
}

const measured = (value: number | null, reason: string): Figure<number> =>
  value === null ? { value, label: 'measured', reason } : { value, label: 'measured' }

const names = (db: Database.Database, sql: string, id: string): string[] =>
  (db.prepare(sql).all(id) as { name: string }[]).map((r) => r.name)

/** Every name with the number of sessions using it, most used first. */
export function nameOptions(
  db: Database.Database,
  table: string,
  id: string,
  link: string
): LabelOption[] {
  return db
    .prepare(
      `SELECT t.name, COUNT(x.session_id) AS sessions FROM ${table} t
       LEFT JOIN ${link} x ON x.${id} = t.${id}
       GROUP BY t.${id} ORDER BY sessions DESC, t.name COLLATE NOCASE`
    )
    .all() as LabelOption[]
}

function models(db: Database.Database, sessionId: string, total: number | null): SessionModelRow[] {
  const rows = db
    .prepare(
      `SELECT model_key, COUNT(*) AS n, SUM(input_tokens) AS tin, SUM(output_tokens) AS tout,
              SUM(cache_read_tokens) AS tcr, SUM(cache_creation_tokens) AS tcc,
              SUM(cost_micro_usd) AS cost, SUM(unpriced_count) AS unpriced,
              SUM(incomplete_count) AS incomplete
       FROM usage_rollup WHERE session_id = ? GROUP BY model_key
       ORDER BY cost IS NULL, cost DESC, model_key`
    )
    .all(sessionId) as {
    model_key: string
    n: number
    tin: number | null
    tout: number | null
    tcr: number | null
    tcc: number | null
    cost: number | null
    unpriced: number
    incomplete: number
  }[]
  return rows.map((r) => {
    const parts = [r.tin, r.tout, r.tcr, r.tcc]
    const tokens = parts.some((p) => p === null)
      ? null
      : parts.reduce<number>((a, b) => a + (b ?? 0), 0)
    const reason = costReason(r)
    return {
      model: r.model_key,
      tokens: measured(tokens, 'incomplete'),
      cost: reason
        ? { value: null, label: 'estimated', reason }
        : { value: r.cost, label: 'estimated' },
      costShare: r.cost !== null && total !== null && total > 0 ? r.cost / total : null
    }
  })
}

/** The detail for one session, or null when it does not exist. */
export function getSessionDetail(db: Database.Database, sessionId: string): SessionDetail | null {
  const r = db
    .prepare(
      `SELECT s.session_id, s.title, s.cwd, s.git_branch, s.started_at, s.ended_at,
              s.entrypoint, s.claude_version, s.measured_api_duration_ms AS api_ms,
              s.measured_lines_added AS lines_added, s.measured_lines_removed AS lines_removed,
              m.session_id IS NOT NULL AS has_metrics,
              m.total_input_tokens AS tin, m.total_output_tokens AS tout,
              m.total_cache_read_tokens AS tcr, m.total_cache_creation_tokens AS tcc,
              m.cost_micro_usd AS cost, m.cost_subagent_micro_usd AS sub_cost, m.cost_reason,
              m.uncosted_message_count AS uncosted, m.error_count AS errs,
              m.error_count_reason AS errs_reason,
              l.title_override, p.name AS project, t.name AS task, l.rating, l.rating_note, l.updated_at
       FROM sessions s
       LEFT JOIN session_metrics m ON m.session_id = s.session_id
       LEFT JOIN session_labels l ON l.session_id = s.session_id
       LEFT JOIN projects p ON p.project_id = l.project_id
       LEFT JOIN tasks t ON t.task_id = l.task_id
       WHERE s.session_id = ?`
    )
    .get(sessionId) as SessionRow | undefined
  if (!r) return null
  const computed = r.has_metrics === 1
  const notComputed = computed ? null : 'not_computed'

  const tokenFigure = (v: number | null): Figure<number> => measured(v, notComputed ?? 'incomplete')
  const total =
    r.tin === null || r.tout === null || r.tcr === null || r.tcc === null
      ? null
      : r.tin + r.tout + r.tcr + r.tcc

  const subagentMessages = (
    db
      .prepare(
        'SELECT COUNT(*) AS n FROM api_messages WHERE session_id = ? AND agent_id IS NOT NULL'
      )
      .get(sessionId) as { n: number }
  ).n

  const turns = db
    .prepare(
      'SELECT COUNT(*) AS n, COUNT(duration_ms) AS known, SUM(duration_ms) AS ms FROM turns WHERE session_id = ?'
    )
    .get(sessionId) as { n: number; known: number; ms: number | null }
  const activeMs =
    turns.n === 0
      ? measured(null, 'no_turns')
      : turns.known < turns.n
        ? measured(null, 'missing_durations')
        : measured(turns.ms, 'missing_durations')

  const facts = loadSessionFacts(db, sessionId)
  const defaultProject = projectName(r.cwd)
  const { mainCost, ...extras } = sessionExtras(db, sessionId, r.git_branch, r.cost, facts)
  return {
    sessionId: r.session_id,
    importedTitle: r.title,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    cwd: r.cwd,
    gitBranch: extras.branches[0]?.name ?? null,
    claudeVersion: r.claude_version,
    entrypoint: r.entrypoint,
    labels: {
      title: r.title_override,
      project: r.project ?? defaultProject,
      task: r.task,
      taskTypes: names(
        db,
        `SELECT k.name FROM session_task_types x JOIN task_types k ON k.task_type_id = x.task_type_id
         WHERE x.session_id = ? ORDER BY k.name COLLATE NOCASE`,
        sessionId
      ),
      tags: names(
        db,
        `SELECT g.name FROM session_tags x JOIN tags g ON g.tag_id = x.tag_id
         WHERE x.session_id = ? ORDER BY g.name COLLATE NOCASE`,
        sessionId
      ),
      rating: r.rating,
      note: r.rating_note
    },
    defaultProject,
    labelsUpdatedAt: r.updated_at,
    options: {
      projects: nameOptions(db, 'projects', 'project_id', 'session_labels'),
      tasks: nameOptions(db, 'tasks', 'task_id', 'session_labels'),
      tags: nameOptions(db, 'tags', 'tag_id', 'session_tags'),
      taskTypes: nameOptions(db, 'task_types', 'task_type_id', 'session_task_types')
    },
    summary: {
      cost: {
        value: r.cost,
        label: 'estimated',
        uncostedMessages: r.uncosted ?? 0,
        ...(r.cost === null
          ? { reason: notComputed ?? r.cost_reason ?? 'pricing_unavailable' }
          : {}),
        main: mainCost,
        // No subagent responses is a real zero; responses with no priced cost are not.
        subagent:
          subagentMessages === 0
            ? { value: 0, label: 'estimated' }
            : r.sub_cost === null
              ? { value: null, label: 'estimated', reason: notComputed ?? 'unpriced' }
              : { value: r.sub_cost, label: 'estimated' }
      },
      tokens: {
        input: tokenFigure(r.tin),
        output: tokenFigure(r.tout),
        cacheRead: tokenFigure(r.tcr),
        cacheWrite: tokenFigure(r.tcc),
        total: tokenFigure(total)
      },
      durationMs: durationOf(r.started_at, r.ended_at),
      activeMs,
      turns: measured(turns.n, 'no_turns'),
      toolCalls: measured(facts.tools.length, 'no_tool_calls'),
      erroredToolCalls: measured(r.errs, notComputed ?? r.errs_reason ?? 'no_error_data'),
      linesAdded: measured(r.lines_added, 'not_recorded'),
      linesRemoved: measured(r.lines_removed, 'not_recorded'),
      apiMs: measured(r.api_ms, 'no_api_time'),
      models: models(db, sessionId, r.cost),
      ...extras
    }
  }
}
