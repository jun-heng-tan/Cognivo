// Builders for the Projects detail tests: sessions with labels, responses, calls and runs. `derive()` then
// builds the usage rollup and session_metrics from those messages, as an import does.
import type Database from 'better-sqlite3'
import { recomputeSessionMetrics } from '../../../../src/main/domains/analysis/session-metrics-job'
import { recomputeUsageRollup } from '../../../../src/main/domains/analysis/usage-rollup-job'

export const NOWISO = '2026-10-31T20:00:00.000Z'

export interface SessionSeed {
  cwd?: string | null
  title?: string | null
  startedAt?: string | null
  endedAt?: string | null
  apiMs?: number | null
  linesAdded?: number | null
  linesRemoved?: number | null
  gitBranch?: string | null
  /** Project label; undefined leaves the session without a labels row (folder fallback). */
  project?: string
  task?: string | null
  taskTypes?: string[]
  tags?: string[]
  rating?: number | null
  titleOverride?: string | null
  note?: string | null
}

function nameId(db: Database.Database, table: string, idCol: string, name: string): number {
  db.prepare(`INSERT OR IGNORE INTO ${table} (name) VALUES (?)`).run(name)
  return (
    db.prepare(`SELECT ${idCol} AS id FROM ${table} WHERE name = ? COLLATE NOCASE`).get(name) as {
      id: number
    }
  ).id
}

export function session(db: Database.Database, id: string, o: SessionSeed = {}): void {
  db.prepare(
    `INSERT INTO sessions (session_id, cwd, title, started_at, ended_at, measured_api_duration_ms,
       measured_lines_added, measured_lines_removed, git_branch, source_path)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'p')`
  ).run(
    id,
    o.cwd === undefined ? `/w/${id}` : o.cwd,
    o.title ?? null,
    o.startedAt ?? null,
    o.endedAt ?? null,
    o.apiMs ?? null,
    o.linesAdded ?? null,
    o.linesRemoved ?? null,
    o.gitBranch ?? null
  )
  if (o.project === undefined) return
  db.prepare(
    `INSERT INTO session_labels (session_id, project_id, task_id, rating, title_override, rating_note)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    nameId(db, 'projects', 'project_id', o.project),
    o.task ? nameId(db, 'tasks', 'task_id', o.task) : null,
    o.rating ?? null,
    o.titleOverride ?? null,
    o.note ?? null
  )
  for (const t of o.taskTypes ?? [])
    db.prepare('INSERT INTO session_task_types (session_id, task_type_id) VALUES (?, ?)').run(
      id,
      nameId(db, 'task_types', 'task_type_id', t)
    )
  for (const t of o.tags ?? [])
    db.prepare('INSERT INTO session_tags (session_id, tag_id) VALUES (?, ?)').run(
      id,
      nameId(db, 'tags', 'tag_id', t)
    )
}

export interface ResponseSeed {
  model?: string | null
  /** Priced cost; null is unpriced. */
  cost?: number | null
  /** Marks the response incomplete (cost NULL, input tokens NULL). */
  incomplete?: boolean
  tin?: number | null
  tout?: number | null
  tcr?: number | null
  tcc?: number | null
  skill?: string | null
  agent?: string | null
}

let seq = 0
/** A response of session `sid` at `at`; returns its message id. */
export function response(
  db: Database.Database,
  sid: string,
  at: string,
  o: ResponseSeed = {},
  id = `m${++seq}`
): string {
  const cost = o.cost === undefined ? 100 : o.cost
  const status = o.incomplete ? 'incomplete' : cost === null ? 'unpriced' : 'priced'
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, agent_id, model, occurred_at, skill, input_tokens,
       output_tokens, cache_read_tokens, cache_creation_tokens, cost_status, derived_cost_micro_usd)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    sid,
    o.agent ?? null,
    o.model === undefined ? 'claude-sonnet-5-5' : o.model,
    at,
    o.skill ?? null,
    o.incomplete ? null : o.tin === undefined ? 10 : o.tin,
    o.tout === undefined ? 5 : o.tout,
    o.tcr === undefined ? 30 : o.tcr,
    o.tcc === undefined ? 10 : o.tcc,
    status,
    o.incomplete ? null : cost
  )
  return id
}

let callSeq = 0
/** A tool call made by response `messageId`; returns its tool use id. */
export function call(
  db: Database.Database,
  sid: string,
  messageId: string,
  o: {
    name?: string
    skill?: string | null
    error?: 0 | 1 | null
    at?: string | null
    agent?: string | null
    fileHash?: string | null
    id?: string
  } = {}
): string {
  const id = o.id ?? `t${++callSeq}`
  db.prepare(
    `INSERT INTO tool_events (tool_use_id, message_id, session_id, agent_id, tool_name, is_error, occurred_at,
       skill_name, file_path_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    messageId,
    sid,
    o.agent ?? null,
    o.name ?? (o.skill ? 'Skill' : 'Read'),
    o.error === undefined ? 0 : o.error,
    o.at === undefined ? null : o.at,
    o.skill ?? null,
    o.fileHash ?? null
  )
  return id
}

export function run(
  db: Database.Database,
  sid: string,
  agentId: string,
  type: string | null,
  toolUseId: string | null
): void {
  db.prepare(
    'INSERT INTO subagent_runs (agent_id, session_id, agent_type, tool_use_id) VALUES (?, ?, ?, ?)'
  ).run(agentId, sid, type, toolUseId)
}

/** Builds usage_rollup and session_metrics from the stored messages. */
export function derive(db: Database.Database): void {
  recomputeUsageRollup(db, { now: NOWISO })
  recomputeSessionMetrics(db, { now: NOWISO })
}
