// Builders for the Calls and per-turn tests: one session 's' with responses, calls, runs, turns and compactions.
import type Database from 'better-sqlite3'

export const at = (minute: number, second = 0): string =>
  `2026-12-01T10:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000Z`

export function seedSession(db: Database.Database, id = 's'): void {
  db.prepare(
    `INSERT INTO sessions (session_id, cwd, started_at, ended_at, source_path)
     VALUES (?, '/home/u/app', ?, ?, 'p')`
  ).run(id, at(0), at(59))
}

export function turn(
  db: Database.Database,
  id: string,
  minute: number,
  durationMs: number | null = null
): void {
  db.prepare(
    "INSERT INTO turns (turn_id, session_id, prompted_at, duration_ms) VALUES (?, 's', ?, ?)"
  ).run(id, at(minute), durationMs)
}

/** `cost` null is an unpriced response. */
export function response(
  db: Database.Database,
  id: string,
  minute: number,
  o: { agent?: string; cost?: number | null; skill?: string } = {}
): void {
  const cost = o.cost === undefined ? 100 : o.cost
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, agent_id, model, occurred_at, skill, input_tokens,
       output_tokens, cache_read_tokens, cache_creation_tokens, cost_status, derived_cost_micro_usd)
     VALUES (?, 's', ?, 'claude-opus-5-5', ?, ?, 10, 0, 0, 0, ?, ?)`
  ).run(
    id,
    o.agent ?? null,
    at(minute),
    o.skill ?? null,
    cost === null ? 'unpriced' : 'priced',
    cost
  )
}

/** `time` undefined is the call's own time = its response's minute; null stores no call time. */
export function call(
  db: Database.Database,
  id: string,
  messageId: string,
  o: {
    name?: string
    agent?: string
    error?: 0 | 1 | null
    rejected?: 0 | 1
    time?: string | null
  } = {}
): void {
  db.prepare(
    `INSERT INTO tool_events (tool_use_id, message_id, session_id, agent_id, tool_name, is_error,
       human_rejected, occurred_at) VALUES (?, ?, 's', ?, ?, ?, ?, ?)`
  ).run(
    id,
    messageId,
    o.agent ?? null,
    o.name ?? 'Read',
    o.error === undefined ? 0 : o.error,
    o.rejected ?? null,
    o.time === undefined ? null : o.time
  )
}

export function run(
  db: Database.Database,
  agent: string,
  type: string | null,
  toolUse: string | null
): void {
  db.prepare(
    "INSERT INTO subagent_runs (agent_id, session_id, agent_type, tool_use_id) VALUES (?, 's', ?, ?)"
  ).run(agent, type, toolUse)
}

export function compaction(db: Database.Database, id: string, turnId: string | null): void {
  db.prepare(
    "INSERT INTO compactions (compaction_id, session_id, turn_id, occurred_at) VALUES (?, 's', ?, ?)"
  ).run(id, turnId, at(30))
}
