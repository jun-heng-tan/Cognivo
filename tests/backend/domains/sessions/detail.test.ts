import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getSessionDetail } from '../../../../src/main/domains/sessions/detail'
import {
  ensureDefaultLabels,
  updateSessionLabels
} from '../../../../src/main/domains/sessions/labels'
import { handleSessionsGet, handleSessionsUpdate } from '../../../../src/main/ipc/sessions'
import type { ConsentState, LabelUpdate } from '../../../../src/shared/ipc-contract'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { recomputeSessionMetrics } from '../../../../src/analysis-engine/session-metrics'
import { openStore } from '../../../../src/main/store/connection'

const T = '2026-11-18T14:05:00.000Z'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-detail-'))
  db = openStore(join(dir, 't.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function session(
  id: string,
  o: { lines?: [number | null, number | null]; metrics?: boolean; cost?: number | null } = {}
): void {
  db.prepare(
    `INSERT INTO sessions (session_id, cwd, title, git_branch, started_at, ended_at,
       measured_lines_added, measured_lines_removed, source_path)
     VALUES (?, '/home/u/payments-api', 'Login redirect loop', 'fix/login', ?, '2026-11-18T15:17:00.000Z', ?, ?, 'p')`
  ).run(id, T, ...(o.lines ?? [112, 48]))
  if (o.metrics === false) return
  db.prepare(
    `INSERT INTO session_metrics (session_id, total_input_tokens, total_output_tokens, total_cache_read_tokens,
       total_cache_creation_tokens, cost_micro_usd, cost_subagent_micro_usd, cost_reason,
       uncosted_message_count, error_count, computed_at)
     VALUES (?, 100, 20, 800, 80, ?, NULL, ?, 2, 1, ?)`
  ).run(id, o.cost === undefined ? 6_000_000 : o.cost, o.cost === null ? 'unpriced' : null, T)
}
let n = 0
function message(sessionId: string, agentId: string | null = null): string {
  const id = `m${++n}`
  db.prepare(
    'INSERT INTO api_messages (message_id, session_id, agent_id, occurred_at) VALUES (?, ?, ?, ?)'
  ).run(id, sessionId, agentId, T)
  return id
}
function tool(sessionId: string, name: string, isError: 0 | 1 | null = 0): void {
  const m = message(sessionId)
  db.prepare(
    'INSERT INTO tool_events (tool_use_id, message_id, session_id, tool_name, is_error) VALUES (?, ?, ?, ?, ?)'
  ).run(`t${++n}`, m, sessionId, name, isError)
}
function turn(sessionId: string, durationMs: number | null): void {
  db.prepare(
    'INSERT INTO turns (turn_id, session_id, prompted_at, duration_ms) VALUES (?, ?, ?, ?)'
  ).run(`u${++n}`, sessionId, T, durationMs)
}
function rollup(sessionId: string, model: string, tokens: number, cost: number | null): void {
  db.prepare(
    `INSERT INTO usage_rollup (hour_start, session_id, model_key, request_count, input_tokens, output_tokens,
       cache_read_tokens, cache_creation_tokens, cost_micro_usd, unpriced_count, computed_at)
     VALUES (?, ?, ?, 1, ?, 0, 0, 0, ?, ?, ?)`
  ).run(T, sessionId, model, tokens, cost, cost === null ? 1 : 0, T)
}

describe('getSessionDetail', () => {
  it('returns null for an unknown session', () => {
    expect(getSessionDetail(db, 'nope')).toBeNull()
  })

  it('shows the folder project and empty labels before anything is saved', () => {
    session('a')
    ensureDefaultLabels(db)
    const d = getSessionDetail(db, 'a')!
    expect(d.importedTitle).toBe('Login redirect loop')
    expect(d.defaultProject).toBe('payments-api')
    expect(d.labels).toEqual({
      title: null,
      project: 'payments-api',
      task: null,
      taskTypes: [],
      tags: [],
      rating: null,
      note: null
    })
    expect(d.labelsUpdatedAt).toBeNull()
  })

  it('returns saved labels and the names to pick from with their session counts', () => {
    session('a')
    session('b')
    ensureDefaultLabels(db)
    const u: LabelUpdate = {
      sessionId: 'a',
      title: 'Fix login',
      project: 'client-x',
      task: 'JIRA-1',
      taskTypes: ['Review', 'Bug fix'],
      tags: ['auth'],
      rating: 4,
      note: 'ok'
    }
    updateSessionLabels(db, u)
    updateSessionLabels(db, {
      ...u,
      sessionId: 'b',
      project: 'payments-api',
      taskTypes: ['Bug fix']
    })
    const d = getSessionDetail(db, 'a')!
    expect(d.labels).toEqual({ ...u, sessionId: undefined, taskTypes: ['Bug fix', 'Review'] })
    expect(d.options.projects).toEqual([
      { name: 'client-x', sessions: 1 },
      { name: 'payments-api', sessions: 1 }
    ])
    expect(d.options.taskTypes).toEqual([
      { name: 'Bug fix', sessions: 2 },
      { name: 'Review', sessions: 1 }
    ])
    expect(d.options.tags).toEqual([{ name: 'auth', sessions: 2 }])
  })

  it('summarizes cost, tokens, time, turns, tools and lines from stored data', () => {
    session('a')
    message('a', 'agent-1')
    turn('a', 30 * 60_000)
    turn('a', 18 * 60_000)
    tool('a', 'Read')
    tool('a', 'Read')
    tool('a', 'Bash', 1)
    const s = getSessionDetail(db, 'a')!.summary
    expect(s.cost).toMatchObject({ value: 6_000_000, uncostedMessages: 2, label: 'estimated' })
    expect(s.cost.subagent).toEqual({ value: null, label: 'estimated', reason: 'unpriced' })
    expect(s.tokens.total).toEqual({ value: 1000, label: 'measured' })
    expect(s.tokens.cacheRead.value).toBe(800)
    expect(s.durationMs.value).toBe(72 * 60_000)
    expect(s.activeMs).toEqual({ value: 48 * 60_000, label: 'measured' })
    expect(s.turns.value).toBe(2)
    expect(s.toolCalls.value).toBe(3)
    expect(s.erroredToolCalls.value).toBe(1)
    expect([s.linesAdded.value, s.linesRemoved.value]).toEqual([112, 48])
  })

  it('says why a figure is not available instead of showing 0', () => {
    session('a', { lines: [null, null], cost: null })
    turn('a', null)
    const s = getSessionDetail(db, 'a')!.summary
    expect(s.cost).toMatchObject({ value: null, reason: 'unpriced' })
    expect(s.cost.subagent).toEqual({ value: 0, label: 'estimated' }) // no subagents is a real zero
    expect(s.activeMs).toEqual({ value: null, label: 'measured', reason: 'missing_durations' })
    expect(s.linesAdded).toEqual({ value: null, label: 'measured', reason: 'not_recorded' })
    expect(s.toolCalls.value).toBe(0)

    session('b', { metrics: false })
    const b = getSessionDetail(db, 'b')!.summary
    expect(b.activeMs.reason).toBe('no_turns')
    expect(b.cost.reason).toBe('not_computed')
    expect(b.tokens.total.reason).toBe('not_computed')
    expect(b.erroredToolCalls.reason).toBe('not_computed')
  })

  it('lists models by cost with shares that add up to the session cost', () => {
    session('a', { cost: 6_000_000 })
    rollup('a', 'claude-opus-5-5', 2_310_000, 5_000_000)
    rollup('a', 'claude-haiku-5-5', 320_000, 1_000_000)
    const m = getSessionDetail(db, 'a')!.summary.models
    expect(m.map((r) => r.model)).toEqual(['claude-opus-5-5', 'claude-haiku-5-5'])
    expect(m[0]!.tokens.value).toBe(2_310_000)
    expect(m[0]!.costShare).toBeCloseTo(5 / 6)
    expect(m.reduce((a, r) => a + (r.costShare ?? 0), 0)).toBeCloseTo(1)
    expect(m.reduce((a, r) => a + (r.cost.value ?? 0), 0)).toBe(6_000_000)
  })

  it('gives an unpriced model no cost and no share, with the reason', () => {
    session('a', { cost: 1_000_000 })
    rollup('a', 'claude-opus-5-5', 10, 1_000_000)
    rollup('a', 'mystery', 10, null)
    const m = getSessionDetail(db, 'a')!.summary.models
    expect(m[1]).toMatchObject({ model: 'mystery', costShare: null })
    expect(m[1]!.cost).toEqual({ value: null, label: 'estimated', reason: 'unpriced' })
  })
})

describe('session extras', () => {
  function response(
    id: string,
    o: {
      agent?: string
      skill?: string
      tokens?: number | null
      cost?: number | null
      thinking?: number | null
      effort?: string
    } = {}
  ): void {
    const cost = o.cost === undefined ? 100 : o.cost
    db.prepare(
      `INSERT INTO api_messages (message_id, session_id, agent_id, model, occurred_at, skill, effort, input_tokens,
         output_tokens, cache_read_tokens, cache_creation_tokens, thinking_tokens, cost_status, derived_cost_micro_usd)
       VALUES (?, 'a', ?, 'claude-opus-5-5', ?, ?, ?, ?, 0, 0, 0, ?, ?, ?)`
    ).run(
      id,
      o.agent ?? null,
      T,
      o.skill ?? null,
      o.effort ?? null,
      o.tokens === undefined ? 10 : o.tokens,
      o.thinking === undefined ? 1 : o.thinking,
      cost === null ? 'unpriced' : 'priced',
      cost
    )
  }
  function call(
    id: string,
    messageId: string,
    o: {
      name?: string
      agent?: string
      skill?: string
      error?: 0 | 1 | null
      decision?: 'accept' | 'reject'
      rejected?: 0 | 1
      file?: string
    } = {}
  ): void {
    db.prepare(
      `INSERT INTO tool_events (tool_use_id, message_id, session_id, agent_id, tool_name, is_error, skill_name,
         permission_decision, human_rejected, file_path_hash) VALUES (?, ?, 'a', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      messageId,
      o.agent ?? null,
      o.name ?? 'Read',
      o.error === undefined ? 0 : o.error,
      o.skill ?? null,
      o.decision ?? null,
      o.rejected ?? null,
      o.file ?? null
    )
  }
  const run = (agent: string, type: string | null, toolUse: string | null): void => {
    db.prepare(
      "INSERT INTO subagent_runs (agent_id, session_id, agent_type, tool_use_id) VALUES (?, 'a', ?, ?)"
    ).run(agent, type, toolUse)
  }
  const summary = () => getSessionDetail(db, 'a')!.summary
  const recompute = () => recomputeSessionMetrics(db, { sessionIds: ['a'], now: T })
  beforeEach(() => session('a', { metrics: false }))

  it('splits tokens and cost by skill, subagents included, adding up to the session', () => {
    response('m1', { skill: 'debugging', cost: 300 })
    response('m2', { cost: 500 })
    response('s1', { agent: 'x', cost: 200 })
    call('t1', 'm1', { name: 'Agent' })
    run('x', 'Explore', 't1')
    recompute()
    const s = summary()
    expect(s.skills.map((r) => [r.skill, r.tokens.value, r.cost.value, r.subagentCost])).toEqual([
      ['debugging', 20, 500, 200],
      [null, 10, 500, null]
    ])
    expect(s.skills.reduce((n, r) => n + (r.cost.value ?? 0), 0)).toBe(s.cost.value)
    expect(s.skills.reduce((n, r) => n + (r.tokens.value ?? 0), 0)).toBe(s.tokens.total.value)
    expect([s.cost.main.value, s.cost.subagent.value]).toEqual([800, 200])
    expect(s.subagents).toEqual([
      {
        agentId: 'x',
        type: 'Explore',
        skills: ['debugging'],
        models: ['claude-opus-5-5'],
        tokens: { value: 10, label: 'measured' },
        cost: { value: 200, label: 'estimated' },
        toolCalls: 0,
        errored: { value: 0, label: 'measured' }
      }
    ])
  })

  it('shows a called skill with no responses as unavailable, not 0, and counts prefixed calls', () => {
    response('m1', { skill: 'skill-creator' })
    call('t1', 'm1', { name: 'Skill', skill: 'plug:skill-creator' })
    call('t2', 'm1', { name: 'Skill', skill: 'testing' })
    recompute()
    const rows = summary().skills
    expect(rows.map((r) => [r.skill, r.calls])).toEqual([
      ['skill-creator', 1],
      ['testing', 1]
    ])
    expect(rows[1]).toMatchObject({
      tokens: { value: null, reason: 'no_responses' },
      cost: { value: null, reason: 'no_responses' },
      costShare: null
    })
  })

  it('has no skill rows when no skill was used', () => {
    response('m1')
    expect(summary().skills).toEqual([])
  })

  it('keeps missing tokens and unpriced costs unavailable with the reason', () => {
    response('m1', { skill: 'a', tokens: null, cost: null, thinking: null })
    const s = summary()
    expect(s.skills[0]!.tokens).toMatchObject({ value: null, reason: 'incomplete' })
    expect(s.skills[0]!.cost).toMatchObject({ value: null, reason: 'unpriced' })
    expect(s.thinkingTokens).toMatchObject({ value: null, reason: 'incomplete' })
    expect(s.cost.main).toMatchObject({ value: null, reason: 'unpriced' })
  })

  it('lists a subagent with responses but no run row', () => {
    response('s1', { agent: 'x' })
    call('t1', 's1', { agent: 'x', error: 1 })
    expect(summary().subagents).toMatchObject([
      { agentId: 'x', type: null, skills: [], toolCalls: 1, errored: { value: 1 } }
    ])
  })

  it('groups MCP tools by server', () => {
    response('m1')
    call('t1', 'm1', { name: 'mcp__claude_ai_Docs__guide' })
    call('t2', 'm1', { name: 'mcp__claude_ai_Docs__read', error: 1 })
    call('t3', 'm1', { name: 'mcp__git__log', error: null })
    call('t4', 'm1', { name: 'Read' })
    expect(summary().mcpServers).toEqual([
      { server: 'claude_ai_Docs', calls: 2, errored: { value: 1, label: 'measured' } },
      {
        server: 'git',
        calls: 1,
        errored: { value: null, label: 'measured', reason: 'no_error_data' }
      }
    ])
  })

  it('counts distinct files, and rejections only when decisions were recorded', () => {
    response('m1')
    call('t1', 'm1', { file: 'h1' })
    call('t2', 'm1', { file: 'h1' })
    call('t3', 'm1', { file: 'h2' })
    expect(summary().filesTouched).toBe(2)
    expect(summary().rejectedToolCalls).toMatchObject({ value: null, reason: 'no_permission_data' })
    call('t4', 'm1', { decision: 'reject', rejected: 1 })
    call('t5', 'm1', { decision: 'reject', rejected: 0 })
    expect(summary().rejectedToolCalls.value).toBe(1)
  })

  it('lists every branch, most turns first, and the last seen one', () => {
    const t = db.prepare(
      "INSERT INTO turns (turn_id, session_id, prompted_at, git_branch) VALUES (?, 'a', ?, ?)"
    )
    t.run('1', T, 'main')
    t.run('2', T, 'feat')
    t.run('3', T, 'feat')
    expect(summary().branches).toEqual([
      { name: 'feat', turns: 2 },
      { name: 'main', turns: 1 },
      { name: 'fix/login', turns: 0 }
    ])
    expect(getSessionDetail(db, 'a')!.gitBranch).toBe('feat')
  })

  it('lists compactions in order and efforts by use', () => {
    const c = db.prepare(
      `INSERT INTO compactions (compaction_id, session_id, occurred_at, trigger, pre_tokens, post_tokens)
       VALUES (?, 'a', ?, ?, ?, ?)`
    )
    c.run('2', '2026-11-18T15:00:00.000Z', null, null, null)
    c.run('1', T, 'auto', 900, 100)
    response('m1', { effort: 'low' })
    response('m2', { effort: 'high' })
    response('m3', { effort: 'high' })
    const s = summary()
    expect(s.compactions).toEqual([
      { occurredAt: T, trigger: 'auto', tokensBefore: 900, tokensAfter: 100 },
      {
        occurredAt: '2026-11-18T15:00:00.000Z',
        trigger: null,
        tokensBefore: null,
        tokensAfter: null
      }
    ])
    expect(s.efforts).toEqual([
      { effort: 'high', responses: 2 },
      { effort: 'low', responses: 1 }
    ])
    expect(s.apiMs).toMatchObject({ value: null, reason: 'no_api_time' })
  })

  it('splits responses into Tools rows that add up to the session cost, subagents included', () => {
    response('m1', { cost: 300 })
    call('t1', 'm1', { name: 'Edit', error: 1 })
    response('m2', { cost: 200 })
    call('t2', 'm2', { name: 'Bash' })
    call('t3', 'm2', { name: 'Edit' })
    response('m3', { cost: 100 })
    response('m4', { cost: 50 })
    call('t4', 'm4', { name: 'Agent' })
    run('x', 'Explore', 't4')
    response('s1', { agent: 'x', cost: 25 })
    call('t5', 's1', { agent: 'x', name: 'Grep' })
    recompute()
    const s = summary()
    expect(s.tools.map((r) => [r.kind, r.name, r.calls, r.cost.value])).toEqual([
      ['tool', 'Edit', 2, 300],
      ['tool', 'Agent', 1, 50],
      ['tool', 'Grep', 1, 25],
      ['tool', 'Bash', 1, null],
      ['several', '', null, 200],
      ['none', '', null, 100]
    ])
    expect(s.tools.reduce((n, r) => n + (r.cost.value ?? 0), 0)).toBe(s.cost.value)
    expect(s.tools.find((r) => r.name === 'Edit')!.errors).toEqual({ value: 1, label: 'measured' })
    expect(s.tools.find((r) => r.kind === 'several')!.errors).toBeNull()
  })

  it('gives a tool seen only in several-tool responses a row with no responses attributed', () => {
    response('m1', { cost: 200 })
    call('t1', 'm1', { name: 'Bash' })
    call('t2', 'm1', { name: 'Edit' })
    const rows = summary().tools
    expect(rows.map((r) => [r.name, r.calls])).toEqual([
      ['Bash', 1],
      ['Edit', 1],
      ['', null]
    ])
    expect(rows[0]).toMatchObject({
      cost: { value: null, reason: 'no_responses' },
      tokens: { value: null, reason: 'no_responses' },
      costShare: null
    })
  })

  it('counts a response once in Spent on errors, with its share and unpriced count', () => {
    turn('a', null)
    response('m1', { cost: 400 })
    call('t1', 'm1', { name: 'Edit', error: 1 })
    call('t2', 'm1', { name: 'Bash', error: 1 })
    response('m2', { cost: null })
    call('t3', 'm2', { name: 'Edit', error: 1 })
    response('m3', { cost: 600 })
    call('t4', 'm3', { error: 0 })
    recompute()
    const e = summary().spentOnErrors
    expect(e.cost.value).toBe(400)
    expect(e.tokens).toMatchObject({ value: 20, label: 'measured' })
    expect(e.share).toBeCloseTo(0.4)
    expect([e.responses, e.unpriced]).toEqual([2, 1])
    expect(e.turns).toHaveLength(1)
    expect(e.turns[0]).toMatchObject({ turnNumber: 1, tools: ['Edit', 'Bash'] })
  })

  it('leaves a rejected call out of Spent on errors, as the Calls view shows it as rejected', () => {
    response('m1', { cost: 400 })
    call('t1', 'm1', { name: 'Edit', error: 1, decision: 'reject', rejected: 1 })
    expect(summary().spentOnErrors).toMatchObject({
      cost: { value: null, reason: 'no_errored_calls' },
      responses: 0
    })
  })

  it('has no Spent on errors amount when no call errored', () => {
    response('m1')
    call('t1', 'm1', { error: 0 })
    expect(summary().spentOnErrors).toMatchObject({
      cost: { value: null, reason: 'no_errored_calls' },
      responses: 0,
      turns: []
    })
  })
})

describe('session handlers', () => {
  const withStatus = (status: ConsentState['status']) =>
    ({
      getConsentState: () => ({ status, grantedAt: null, policyVersion: 1 })
    }) as unknown as SettingsStore
  const U: LabelUpdate = {
    sessionId: 'a',
    title: 'New',
    project: 'p',
    task: null,
    taskTypes: [],
    tags: [],
    rating: 5,
    note: null
  }

  it('refuse without consent', () => {
    const s = withStatus('revoked')
    expect(handleSessionsGet('a', db, s)).toEqual({ ok: false, error: 'no_consent' })
    expect(handleSessionsUpdate(U, db, s)).toEqual({ ok: false, error: 'no_consent' })
  })

  it('throw on invalid input', () => {
    const s = withStatus('granted')
    expect(() => handleSessionsGet(42, db, s)).toThrow('Invalid session id')
    expect(() => handleSessionsUpdate({ ...U, project: '' }, db, s)).toThrow(
      'Invalid session update'
    )
  })

  it('return not_found for an unknown session', () => {
    const s = withStatus('granted')
    expect(handleSessionsGet('nope', db, s)).toEqual({ ok: false, error: 'not_found' })
    expect(handleSessionsUpdate({ ...U, sessionId: 'nope' }, db, s)).toEqual({
      ok: false,
      error: 'not_found'
    })
  })

  it('update saves and returns the fresh detail', () => {
    session('a')
    const r = handleSessionsUpdate(U, db, withStatus('granted'), T)
    expect(r.ok && r.data.labels).toMatchObject({ title: 'New', project: 'p', rating: 5 })
    expect(r.ok && r.data.labelsUpdatedAt).toBe(T)
  })

  it('update returns busy when the database stays locked', () => {
    session('a')
    const other = openStore(join(dir, 't.db'))
    other.pragma('busy_timeout = 0')
    db.pragma('busy_timeout = 0')
    other.exec('BEGIN IMMEDIATE')
    try {
      expect(handleSessionsUpdate(U, db, withStatus('granted'))).toEqual({
        ok: false,
        error: 'busy'
      })
    } finally {
      other.exec('ROLLBACK')
      other.close()
    }
  })
})
