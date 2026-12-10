// The parts of the session Overview that need per-response detail: cost split, skills, subagents, MCP servers,
// branches and compactions. Computed for one session on read, nothing cached. Read-only; no message text.
// Token sums are NULL when any response lacks a count; costs sum priced and fallback responses (session-metrics rules).
import type Database from 'better-sqlite3'
import { attributeSkills, matchCalledSkills } from '../../analysis-engine/skill-attribution'
import { costOf, sumOrNull } from '../../analysis-engine/session-metrics'
import type {
  Figure,
  SessionDetail,
  SessionMcpRow,
  SessionSkillRow,
  SessionSubagentRow,
  SpentOnErrors,
  ToolCostRow
} from '../../shared/ipc-contract'
import {
  byCost,
  costFigure,
  distinct,
  erroredFigure,
  group,
  isErrored,
  mcpServerOf,
  measured,
  responsesOf,
  tokensFigure,
  unpricedCount
} from './figures'
import type { Response, Run, SessionFacts, Tool } from './figures'

type Extras = Pick<
  SessionDetail['summary'],
  | 'skills'
  | 'subagents'
  | 'mcpServers'
  | 'tools'
  | 'spentOnErrors'
  | 'filesTouched'
  | 'branches'
  | 'compactions'
  | 'thinkingTokens'
  | 'rejectedToolCalls'
  | 'efforts'
> & { mainCost: Figure<number> }

function skillRows(
  responses: Response[],
  tools: Tool[],
  skillOf: Map<string, string | null>,
  total: number | null
): SessionSkillRow[] {
  const bySkill = group(responses, (r) => skillOf.get(r.message_id) ?? null)
  const attributed = new Set(distinct([...bySkill.keys()]))
  const calls = tools.map((t) => t.skill_name).filter((n): n is string => n !== null)
  const matched = matchCalledSkills(calls, attributed)
  const callCount = new Map<string, number>()
  for (const c of calls) {
    const name = matched.get(c) ?? c
    callCount.set(name, (callCount.get(name) ?? 0) + 1)
  }

  const names = [...new Set([...attributed, ...callCount.keys()])].sort((a, b) =>
    a.localeCompare(b)
  )
  const row = (skill: string | null): SessionSkillRow => {
    const rows = bySkill.get(skill) ?? []
    const cost: Figure<number> =
      rows.length === 0
        ? { value: null, label: 'estimated', reason: 'no_responses' }
        : costFigure(rows)
    return {
      skill,
      calls: skill === null ? 0 : (callCount.get(skill) ?? 0),
      tokens: tokensFigure(rows),
      cost,
      subagentCost: costOf(rows.filter((r) => r.agent_id !== null)),
      costShare: cost.value !== null && total !== null && total > 0 ? cost.value / total : null
    }
  }
  const out = names.map(row).sort(byCost)
  // "No skill" last, so the rows add up to the session.
  return out.length > 0 && bySkill.has(null) ? [...out, row(null)] : out
}

export function subagentRows(
  responses: Response[],
  tools: Tool[],
  skillOf: Map<string, string | null>,
  runs: Pick<Run, 'agent_id' | 'agent_type'>[]
): SessionSubagentRow[] {
  const types = new Map(runs.map((r) => [r.agent_id, r.agent_type]))
  const responsesOf = group(responses, (r) => r.agent_id)
  const toolsOf = group(tools, (t) => t.agent_id)
  const ids = [...new Set([...types.keys(), ...distinct([...responsesOf.keys()])])]
  return ids
    .map((agentId) => {
      const rows = responsesOf.get(agentId) ?? []
      const calls = toolsOf.get(agentId) ?? []
      return {
        agentId,
        type: types.get(agentId) ?? null,
        skills: distinct(rows.map((r) => skillOf.get(r.message_id) ?? null)),
        models: distinct(rows.map((r) => r.model)),
        tokens: tokensFigure(rows),
        cost: costFigure(rows),
        toolCalls: calls.length,
        errored: erroredFigure(calls)
      }
    })
    .sort((a, b) => byCost(a, b) || a.agentId.localeCompare(b.agentId))
}

/** mcp__<server>__<tool>. */
function mcpRows(tools: Tool[]): SessionMcpRow[] {
  return [...group(tools, (t) => mcpServerOf(t.tool_name))]
    .flatMap(([name, calls]) =>
      name === null ? [] : [{ server: name, calls: calls.length, errored: erroredFigure(calls) }]
    )
    .sort((a, b) => b.calls - a.calls || a.server.localeCompare(b.server))
}

/**
 * The Tools table (D23): each response in exactly one row, a single tool, "several" or "none", so the rows add up
 * to the session cost. Calls and errors count every call to a tool, including calls in several-tool responses.
 */
function toolRows(responses: Response[], tools: Tool[], total: number | null): ToolCostRow[] {
  const callsOf = group(tools, (t) => t.message_id)
  const kindOf = (r: Response): string | null | undefined => {
    const names = distinct((callsOf.get(r.message_id) ?? []).map((t) => t.tool_name))
    return names.length === 0 ? undefined : names.length === 1 ? names[0] : null
  }
  // undefined: no call; null: several tools; a string: that single tool.
  const byKind = group(responses, kindOf)
  const share = (cost: Figure<number>): number | null =>
    cost.value !== null && total !== null && total > 0 ? cost.value / total : null
  const costOfRows = (rows: Response[]): Figure<number> =>
    rows.length === 0
      ? { value: null, label: 'estimated', reason: 'no_responses' }
      : costFigure(rows)

  const named = group(tools, (t) => t.tool_name)
  const toolRow = ([name, calls]: [string, Tool[]]): ToolCostRow => {
    const rows = byKind.get(name) ?? []
    const cost = costOfRows(rows)
    return {
      kind: 'tool',
      name,
      calls: calls.length,
      errors: erroredFigure(calls),
      tokens: tokensFigure(rows),
      cost,
      costShare: share(cost)
    }
  }
  const rest = (kind: 'several' | 'none', rows: Response[] | undefined): ToolCostRow[] => {
    if (!rows || rows.length === 0) return []
    const cost = costOfRows(rows)
    return [
      {
        kind,
        name: '',
        calls: null,
        errors: null,
        tokens: tokensFigure(rows),
        cost,
        costShare: share(cost)
      }
    ]
  }
  return [
    ...[...named].map(toolRow).sort((a, b) => byCost(a, b) || a.name.localeCompare(b.name)),
    ...rest('several', byKind.get(null)),
    ...rest('none', byKind.get(undefined))
  ]
}

/**
 * Direct spend on errors (D24): responses that made an errored call, each once. A slice of the session cost.
 * Rejected calls are left out, so "See these calls" lands on exactly these calls.
 */
function spentOnErrors(facts: SessionFacts, total: number | null): SpentOnErrors {
  const { responses, tools } = facts
  const errored = tools.filter(isErrored)
  const made = responsesOf(responses, errored)
  const cost: Figure<number> =
    made.length === 0
      ? { value: null, label: 'estimated', reason: 'no_errored_calls' }
      : costFigure(made)
  const byTurn = group(errored, (t) => facts.callTurn.get(t.tool_use_id) ?? null)
  const numberOf = new Map(facts.turns.map((t) => [t.turn_id, t.number]))
  const number = (turnId: string | null): number | null =>
    turnId === null ? null : (numberOf.get(turnId) ?? null)
  return {
    cost,
    tokens: tokensFigure(made),
    share: cost.value !== null && total !== null && total > 0 ? cost.value / total : null,
    responses: made.length,
    unpriced: unpricedCount(made),
    turns: [...byTurn]
      .sort(([a], [b]) => (number(a) ?? 0) - (number(b) ?? 0))
      .map(([turnId, calls]) => ({
        turnId,
        turnNumber: number(turnId),
        tools: distinct(calls.map((t) => t.tool_name)),
        cost: costFigure(responsesOf(responses, calls))
      }))
  }
}

/** Turn branches, most turns first, then the last one seen when no turn started on it. */
function branchRows(
  db: Database.Database,
  sessionId: string,
  lastSeen: string | null
): { name: string; turns: number }[] {
  const rows = db
    .prepare(
      `SELECT git_branch AS name, COUNT(*) AS turns FROM turns
       WHERE session_id = ? AND git_branch IS NOT NULL
       GROUP BY git_branch ORDER BY turns DESC, MAX(prompted_at) DESC`
    )
    .all(sessionId) as { name: string; turns: number }[]
  return lastSeen === null || rows.some((r) => r.name === lastSeen)
    ? rows
    : [...rows, { name: lastSeen, turns: 0 }]
}

export function sessionExtras(
  db: Database.Database,
  sessionId: string,
  lastBranch: string | null,
  totalCost: number | null,
  facts: SessionFacts
): Extras {
  const { responses, tools, runs } = facts
  const compactions = db
    .prepare(
      `SELECT occurred_at, trigger, pre_tokens, post_tokens FROM compactions
       WHERE session_id = ? ORDER BY occurred_at, compaction_id`
    )
    .all(sessionId) as {
    occurred_at: string
    trigger: string | null
    pre_tokens: number | null
    post_tokens: number | null
  }[]

  const skillOf = attributeSkills(
    responses.map((r) => ({ messageId: r.message_id, agentId: r.agent_id, skill: r.skill })),
    runs.map((r) => ({ agentId: r.agent_id, toolUseId: r.tool_use_id })),
    new Map(tools.map((t) => [t.tool_use_id, t.message_id]))
  )
  const decisions = tools.filter((t) => t.permission_decision !== null)
  const efforts = group(
    responses.filter((r) => r.effort !== null),
    (r) => r.effort as string
  )

  return {
    mainCost: costFigure(responses.filter((r) => r.agent_id === null)),
    skills: skillRows(responses, tools, skillOf, totalCost),
    subagents: subagentRows(responses, tools, skillOf, runs),
    mcpServers: mcpRows(tools),
    tools: toolRows(responses, tools, totalCost),
    spentOnErrors: spentOnErrors(facts, totalCost),
    filesTouched: distinct(tools.map((t) => t.file_path_hash)).length,
    branches: branchRows(db, sessionId, lastBranch),
    compactions: compactions.map((c) => ({
      occurredAt: c.occurred_at,
      trigger: c.trigger,
      tokensBefore: c.pre_tokens,
      tokensAfter: c.post_tokens
    })),
    thinkingTokens: measured(
      sumOrNull(responses.map((r) => r.thinking_tokens)),
      responses.length === 0 ? 'no_responses' : 'incomplete'
    ),
    // No tool calls is a real zero; calls with no recorded decision are not.
    rejectedToolCalls: measured(
      tools.length > 0 && decisions.length === 0
        ? null
        : decisions.filter((t) => t.human_rejected === 1).length,
      'no_permission_data'
    ),
    efforts: [...efforts]
      .map(([effort, rows]) => ({ effort, responses: rows.length }))
      .sort((a, b) => b.responses - a.responses)
  }
}
