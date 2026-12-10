// Per-turn figures from stored data (plan 5a): the fallback rows of the Turns tab, and the figures 5c adds to its rows.
// Each response and call is tied to a turn by timestamp (D25). Never reads message text.
import type Database from 'better-sqlite3'
import { attributeSkills } from '../../analysis-engine/skill-attribution'
import type { Figure, TurnFigureRow, TurnFigures } from '../../shared/ipc-contract'
import { loadSessionFacts } from './calls'
import {
  costFigure,
  distinct,
  group,
  isErrored,
  measured,
  responsesOf,
  tokensFigure
} from './figures'
import type { TurnInfo } from './figures'

/** Turn figures for one session, or null when it does not exist. */
export function turnFigures(db: Database.Database, sessionId: string): TurnFigures | null {
  const exists = db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(sessionId)
  if (!exists) return null
  const facts = loadSessionFacts(db, sessionId)
  const { responses, tools, runs, turns } = facts
  const skillOf = attributeSkills(
    responses.map((r) => ({ messageId: r.message_id, agentId: r.agent_id, skill: r.skill })),
    runs.map((r) => ({ agentId: r.agent_id, toolUseId: r.tool_use_id })),
    new Map(tools.map((t) => [t.tool_use_id, t.message_id]))
  )
  const compacted = new Set(
    (
      db.prepare('SELECT turn_id FROM compactions WHERE session_id = ?').all(sessionId) as {
        turn_id: string | null
      }[]
    ).map((c) => c.turn_id)
  )
  const responsesIn = group(responses, (r) => facts.responseTurn.get(r.message_id) ?? null)
  const callsIn = group(tools, (t) => facts.callTurn.get(t.tool_use_id) ?? null)
  const runsIn = group(
    runs.filter((r) => r.tool_use_id !== null && facts.callTurn.has(r.tool_use_id)),
    (r) => facts.callTurn.get(r.tool_use_id as string) ?? null
  )

  const row = (turn: TurnInfo | null): TurnFigureRow => {
    const id = turn?.turn_id ?? null
    const rows = responsesIn.get(id) ?? []
    const calls = callsIn.get(id) ?? []
    const errored = calls.filter(isErrored)
    const erroredCost: Figure<number> =
      errored.length === 0
        ? { value: null, label: 'estimated', reason: 'no_errored_calls' }
        : costFigure(responsesOf(responses, errored))
    return {
      turnId: id,
      number: turn?.number ?? null,
      promptedAt: turn?.prompted_at ?? null,
      durationMs: measured(turn?.duration_ms ?? null, turn ? 'not_recorded' : 'session_start'),
      tokens: tokensFigure(rows),
      cost:
        rows.length === 0
          ? { value: null, label: 'estimated', reason: 'no_responses' }
          : costFigure(rows),
      toolCalls: calls.length,
      tools: [...group(calls, (t) => t.tool_name)]
        .map(([name, list]) => ({ name, calls: list.length }))
        .sort((a, b) => b.calls - a.calls || a.name.localeCompare(b.name)),
      erroredCalls: errored.length,
      erroredTools: distinct(errored.map((t) => t.tool_name)),
      erroredCost,
      skills: distinct(rows.map((r) => skillOf.get(r.message_id) ?? null)),
      hasCompaction: compacted.has(id),
      subagentRuns: (runsIn.get(id) ?? []).map((r) => ({
        agentId: r.agent_id,
        agentType: r.agent_type
      }))
    }
  }

  const start = row(null)
  const startHasContent =
    start.toolCalls > 0 || start.hasCompaction || (responsesIn.get(null) ?? []).length > 0
  return { rows: [...(startHasContent ? [start] : []), ...turns.map(row)] }
}
