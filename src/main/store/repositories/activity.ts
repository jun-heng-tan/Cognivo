import type Database from 'better-sqlite3'
import { SESSION_IDS_IN, idsParam } from './ids'

export interface ToolEventRow {
  tool_use_id: string
  message_id: string
  agent_id: string | null
  tool_name: string
  is_error: number | null
  human_rejected: number | null
  permission_decision: string | null
  file_path_hash: string | null
  skill_name: string | null
  occurred_at: string | null
  interrupted: number | null
}

const TOOL_COLUMNS = `tool_use_id, message_id, agent_id, tool_name, is_error, human_rejected,
  permission_decision, file_path_hash, skill_name, occurred_at, interrupted`

/** The tool calls of one session. */
export const sessionToolEvents = (db: Database.Database, sessionId: string): ToolEventRow[] =>
  db
    .prepare(`SELECT ${TOOL_COLUMNS} FROM tool_events WHERE session_id = ?`)
    .all(sessionId) as ToolEventRow[]

/** The tool calls of the given sessions. */
export const toolEventsOfSessions = (
  db: Database.Database,
  sessionIds: readonly string[]
): (ToolEventRow & { session_id: string })[] =>
  db
    .prepare(
      `SELECT session_id, ${TOOL_COLUMNS} FROM tool_events WHERE session_id IN (${SESSION_IDS_IN})`
    )
    .all({ ids: idsParam(sessionIds) }) as (ToolEventRow & { session_id: string })[]

export interface SubagentRunRow {
  agent_id: string
  agent_type: string | null
  tool_use_id: string | null
}

/** The subagent runs of one session. */
export const sessionSubagentRuns = (db: Database.Database, sessionId: string): SubagentRunRow[] =>
  db
    .prepare('SELECT agent_id, agent_type, tool_use_id FROM subagent_runs WHERE session_id = ?')
    .all(sessionId) as SubagentRunRow[]

/** The subagent runs of the given sessions. */
export const subagentRunsOfSessions = (
  db: Database.Database,
  sessionIds: readonly string[]
): (SubagentRunRow & { session_id: string })[] =>
  db
    .prepare(
      `SELECT session_id, agent_id, agent_type, tool_use_id FROM subagent_runs
       WHERE session_id IN (${SESSION_IDS_IN})`
    )
    .all({ ids: idsParam(sessionIds) }) as (SubagentRunRow & { session_id: string })[]

export interface TurnRow {
  turn_id: string
  prompted_at: string
  duration_ms: number | null
}

/** The turns of one session in prompt order. */
export const sessionTurns = (db: Database.Database, sessionId: string): TurnRow[] =>
  db
    .prepare(
      `SELECT turn_id, prompted_at, duration_ms FROM turns WHERE session_id = ?
         ORDER BY prompted_at, rowid`
    )
    .all(sessionId) as TurnRow[]

/** Turn count, turns with a known duration, and their summed duration for one session. */
export const turnDurationTotals = (
  db: Database.Database,
  sessionId: string
): { n: number; known: number; ms: number | null } =>
  db
    .prepare(
      'SELECT COUNT(*) AS n, COUNT(duration_ms) AS known, SUM(duration_ms) AS ms FROM turns WHERE session_id = ?'
    )
    .get(sessionId) as { n: number; known: number; ms: number | null }

/** Turn branches of one session, most turns first. */
export const turnBranchRows = (
  db: Database.Database,
  sessionId: string
): { name: string; turns: number }[] =>
  db
    .prepare(
      `SELECT git_branch AS name, COUNT(*) AS turns FROM turns
       WHERE session_id = ? AND git_branch IS NOT NULL
       GROUP BY git_branch ORDER BY turns DESC, MAX(prompted_at) DESC`
    )
    .all(sessionId) as { name: string; turns: number }[]

/** The turn each compaction of the session happened in. */
export const compactionTurnIds = (db: Database.Database, sessionId: string): (string | null)[] =>
  (
    db.prepare('SELECT turn_id FROM compactions WHERE session_id = ?').all(sessionId) as {
      turn_id: string | null
    }[]
  ).map((c) => c.turn_id)

export interface CompactionRow {
  occurred_at: string
  trigger: string | null
  pre_tokens: number | null
  post_tokens: number | null
}

/** The compactions of one session in time order. */
export const sessionCompactions = (db: Database.Database, sessionId: string): CompactionRow[] =>
  db
    .prepare(
      `SELECT occurred_at, trigger, pre_tokens, post_tokens FROM compactions
       WHERE session_id = ? ORDER BY occurred_at, compaction_id`
    )
    .all(sessionId) as CompactionRow[]

/** Skill names called in the given sessions, most called first. */
export const calledSkillRows = (
  db: Database.Database,
  sessionIds: string[]
): { session_id: string; skill_name: string }[] =>
  db
    .prepare(
      `SELECT session_id, skill_name FROM tool_events
         WHERE session_id IN (${sessionIds.map(() => '?').join(', ')}) AND skill_name IS NOT NULL
         GROUP BY session_id, skill_name ORDER BY session_id, COUNT(*) DESC, skill_name`
    )
    .all(...sessionIds) as { session_id: string; skill_name: string }[]

/** Tool results with a known outcome in [lo, hi]: how many, and how many errored. Only `sessionIds` when given. */
export const toolErrorCounts = (
  db: Database.Database,
  p: { lo: string; hi: string },
  sessionIds?: readonly string[]
): { n: number; errs: number | null } =>
  db
    .prepare(
      `SELECT COUNT(*) AS n, SUM(is_error) AS errs FROM tool_events
       WHERE is_error IS NOT NULL AND occurred_at IS NOT NULL AND occurred_at >= @lo AND occurred_at <= @hi
       ${sessionIds === undefined ? '' : `AND session_id IN (${SESSION_IDS_IN})`}`
    )
    .get(sessionIds === undefined ? p : { ...p, ids: idsParam(sessionIds) }) as {
    n: number
    errs: number | null
  }
