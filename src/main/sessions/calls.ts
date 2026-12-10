// The Calls page (spec §7.4): one row per tool call from stored data, so it works when the source file is gone.
// A call's cost is the cost of the response that made it, never split or summed across calls (D22).
// Also loads the facts of one session (responses, calls, runs, turns) that the summary and the turn figures share.
import type Database from 'better-sqlite3'
import { assignTurns } from '../../analysis-engine/turn-assignment'
import type { CallOutcome, CallPage, CallQuery, CallRow } from '../../shared/ipc-contract'
import { costFigure, group, mcpServerOf, responsesOf, unpricedCount } from './figures'
import type { Response, Run, SessionFacts, Tool, TurnInfo } from './figures'
import { subagentRows } from './summary'

/** Reads one session once: its responses, calls, runs and turns, and the turn each response and call belongs to. */
export function loadSessionFacts(db: Database.Database, sessionId: string): SessionFacts {
  const responses = db
    .prepare(
      `SELECT message_id, agent_id, model, skill, effort, input_tokens, output_tokens, cache_read_tokens,
              cache_creation_tokens, thinking_tokens, cost_status, derived_cost_micro_usd, occurred_at
       FROM api_messages WHERE session_id = ? ORDER BY occurred_at, message_id`
    )
    .all(sessionId) as Response[]
  const tools = db
    .prepare(
      `SELECT tool_use_id, message_id, agent_id, tool_name, is_error, human_rejected, permission_decision,
              file_path_hash, skill_name, occurred_at, interrupted
       FROM tool_events WHERE session_id = ?`
    )
    .all(sessionId) as Tool[]
  const runs = db
    .prepare('SELECT agent_id, agent_type, tool_use_id FROM subagent_runs WHERE session_id = ?')
    .all(sessionId) as Run[]
  const turns = (
    db
      .prepare(
        `SELECT turn_id, prompted_at, duration_ms FROM turns WHERE session_id = ?
         ORDER BY prompted_at, rowid`
      )
      .all(sessionId) as Omit<TurnInfo, 'number'>[]
  ).map((t, i) => ({ ...t, number: i + 1 }))

  const { responseTurn, callTurn } = assignTurns(
    turns.map((t) => ({ turnId: t.turn_id, promptedAt: t.prompted_at })),
    responses.map((r) => ({ id: r.message_id, agentId: r.agent_id, at: r.occurred_at })),
    tools.map((t) => ({
      id: t.tool_use_id,
      messageId: t.message_id,
      agentId: t.agent_id,
      at: t.occurred_at
    })),
    runs.map((r) => ({ agentId: r.agent_id, toolUseId: r.tool_use_id }))
  )
  return { responses, tools, runs, turns, responseTurn, callTurn }
}

function outcomeOf(t: Tool): CallOutcome {
  if (t.human_rejected === 1) return 'rejected'
  if (t.is_error === 1) return 'errored'
  return t.is_error === 0 ? 'succeeded' : 'unknown'
}

/** One row per call of the session, from stored data (also used by the transcript reader to join outcomes). */
export function callRows(facts: SessionFacts): CallRow[] {
  const { responses, tools, runs, turns } = facts
  const byMessage = new Map(responses.map((r) => [r.message_id, r]))
  const sharedBy = new Map([...group(tools, (t) => t.message_id)].map(([id, l]) => [id, l.length]))
  const typeOf = new Map(runs.map((r) => [r.agent_id, r.agent_type]))
  const number = new Map(turns.map((t) => [t.turn_id, t.number]))
  const runOfCall = new Map(
    runs.flatMap((r) => (r.tool_use_id === null ? [] : [[r.tool_use_id, r.agent_id] as const]))
  )
  const runFigures = new Map(
    subagentRows(responses, tools, new Map(), runs).map((s) => [s.agentId, s])
  )

  return tools.map((t) => {
    const response = byMessage.get(t.message_id)
    const turnId = facts.callTurn.get(t.tool_use_id) ?? null
    const agentId = runOfCall.get(t.tool_use_id)
    const run = agentId === undefined ? undefined : runFigures.get(agentId)
    return {
      toolUseId: t.tool_use_id,
      tool: t.tool_name,
      mcpServer: mcpServerOf(t.tool_name),
      outcome: outcomeOf(t),
      occurredAt: t.occurred_at ?? response?.occurred_at ?? null,
      turnId,
      turnNumber: turnId === null ? null : (number.get(turnId) ?? null),
      where:
        t.agent_id === null
          ? { kind: 'main' }
          : { kind: 'subagent', agentId: t.agent_id, agentType: typeOf.get(t.agent_id) ?? null },
      responseCost: response
        ? costFigure([response])
        : { value: null, label: 'estimated', reason: 'no_usage' },
      sharedBy: sharedBy.get(t.message_id) ?? 1,
      run: run
        ? {
            agentId: run.agentId,
            agentType: run.type,
            cost: run.cost,
            tokens: run.tokens,
            toolCalls: run.toolCalls,
            errored: run.errored
          }
        : null
    }
  })
}

const matches = (r: CallRow, q: CallQuery): boolean =>
  (!q.errors || r.outcome === 'errored') &&
  (!q.rejected || r.outcome === 'rejected') &&
  (!q.subagents || r.where.kind === 'subagent' || r.run !== null) &&
  (q.tools.length === 0 || q.tools.includes(r.tool))

/** Time, then tool use id. */
function byTime(a: CallRow, b: CallRow): number {
  const ta = a.occurredAt ?? ''
  const tb = b.occurredAt ?? ''
  return ta < tb
    ? -1
    : ta > tb
      ? 1
      : a.toolUseId < b.toolUseId
        ? -1
        : a.toolUseId > b.toolUseId
          ? 1
          : 0
}

/** A comparator for the query's sort. An unavailable cost is last in both directions; ties go by time. */
function comparator(sort: CallQuery['sort']): (a: CallRow, b: CallRow) => number {
  const sign = sort.dir === 'asc' ? 1 : -1
  if (sort.by === 'time') return (a, b) => sign * byTime(a, b)
  return (a, b) => {
    const ca = a.responseCost.value
    const cb = b.responseCost.value
    if (ca === null || cb === null) return ca === cb ? byTime(a, b) : ca === null ? 1 : -1
    return ca === cb ? byTime(a, b) : sign * (ca - cb)
  }
}

/** The calls of one session, or null when the session does not exist. */
export function listCalls(
  db: Database.Database,
  sessionId: string,
  query: CallQuery
): CallPage | null {
  const exists = db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(sessionId)
  if (!exists) return null
  const facts = loadSessionFacts(db, sessionId)
  const all = callRows(facts)
  const rows = all.filter((r) => matches(r, query)).sort(comparator(query.sort))

  const shown = new Set(rows.map((r) => r.toolUseId))
  const made = responsesOf(
    facts.responses,
    facts.tools.filter((t) => shown.has(t.tool_use_id))
  )

  const counts = group(all, (r) => r.tool)
  return {
    rows,
    total: all.length,
    toolCounts: [...counts]
      .map(([tool, list]) => ({ tool, calls: list.length }))
      .sort((a, b) => a.tool.localeCompare(b.tool)),
    responses: { count: made.length, cost: costFigure(made), unpriced: unpricedCount(made) }
  }
}
