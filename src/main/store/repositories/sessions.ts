import type Database from 'better-sqlite3'
import { idsParam, SESSION_IDS_IN } from './ids'

/** True when the session is stored. */
export const sessionExists = (db: Database.Database, sessionId: string): boolean =>
  db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(sessionId) !== undefined

/** True when at least one session is stored. */
export const anySessions = (db: Database.Database): boolean =>
  db.prepare('SELECT 1 FROM sessions LIMIT 1').get() !== undefined

/** The stored main history file of a session, or undefined when the session is not stored. */
export const sessionSourcePath = (db: Database.Database, sessionId: string): string | undefined =>
  (
    db.prepare('SELECT source_path FROM sessions WHERE session_id = ?').get(sessionId) as
      { source_path: string } | undefined
  )?.source_path

export interface SessionDetailRow {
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

/** The session with its cached metrics and labels joined in, or undefined when it is not stored. */
export const sessionDetailRow = (
  db: Database.Database,
  sessionId: string
): SessionDetailRow | undefined =>
  db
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
    .get(sessionId) as SessionDetailRow | undefined

/** The folder of a session (null while unknown), or undefined when the session is not stored. */
export const sessionCwd = (
  db: Database.Database,
  sessionId: string
): { cwd: string | null } | undefined =>
  db.prepare('SELECT cwd FROM sessions WHERE session_id = ?').get(sessionId) as
    { cwd: string | null } | undefined

const EXPIRED = 'COALESCE(ended_at, started_at) < ?'

/** How many sessions ended (or, without an end, started) before the cutoff. Sessions with neither time are skipped. */
export const countExpiredSessions = (db: Database.Database, cutoffIso: string): number =>
  db
    .prepare<[string], { n: number }>(`SELECT COUNT(*) AS n FROM sessions WHERE ${EXPIRED}`)
    .get(cutoffIso)?.n ?? 0

/** Ids of the sessions that ended (or, without an end, started) before the cutoff. */
export const expiredSessionIds = (db: Database.Database, cutoffIso: string): string[] =>
  db
    .prepare<[string], { session_id: string }>(`SELECT session_id FROM sessions WHERE ${EXPIRED}`)
    .all(cutoffIso)
    .map((r) => r.session_id)

/** Deletes the given sessions (children cascade); returns how many were removed. */
export const deleteSessionsById = (db: Database.Database, sessionIds: string[]): number =>
  db
    .prepare(`DELETE FROM sessions WHERE session_id IN (${sessionIds.map(() => '?').join(',')})`)
    .run(...sessionIds).changes

/** Every stored session id. */
export const allSessionIds = (db: Database.Database): string[] =>
  (db.prepare('SELECT session_id FROM sessions').all() as { session_id: string }[]).map(
    (r) => r.session_id
  )

/** The given ids that are stored sessions, as a set. */
export const existingSessionIds = (db: Database.Database, ids: readonly string[]): Set<string> =>
  new Set(
    db
      .prepare<{ ids: string }, { session_id: string }>(
        `SELECT session_id FROM sessions WHERE session_id IN (${SESSION_IDS_IN})`
      )
      .all({ ids: idsParam(ids) })
      .map((r) => r.session_id)
  )

/**
 * Sessions that have api_messages but no usage_rollup rows or no session_metrics row; with `uncosted`,
 * also sessions that have a message with cost_status NULL.
 */
export const incompleteSessionIds = (db: Database.Database, uncosted = false): string[] =>
  (
    db
      .prepare(
        `SELECT s.session_id AS id FROM sessions s
         WHERE EXISTS (SELECT 1 FROM api_messages m WHERE m.session_id = s.session_id)
           AND (NOT EXISTS (SELECT 1 FROM usage_rollup u WHERE u.session_id = s.session_id)
                OR NOT EXISTS (SELECT 1 FROM session_metrics x WHERE x.session_id = s.session_id)
                ${
                  uncosted
                    ? 'OR EXISTS (SELECT 1 FROM api_messages c WHERE c.session_id = s.session_id AND c.cost_status IS NULL)'
                    : ''
                })`
      )
      .all() as { id: string }[]
  ).map((r) => r.id)
