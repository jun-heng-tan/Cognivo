import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { listCalls } from '../../../../src/main/domains/sessions/calls'
import { handleSessionsCalls, parseCallQuery } from '../../../../src/main/ipc/sessions'
import type { CallQuery, ConsentState } from '../../../../src/shared/ipc-contract'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'
import { call, response, run, seedSession, turn } from './fixture'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-calls-'))
  db = openStore(join(dir, 't.db'))
  seedSession(db)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const query = (extra: Partial<CallQuery> = {}): CallQuery => ({
  sessionId: 's',
  errors: false,
  subagents: false,
  rejected: false,
  tools: [],
  sort: { by: 'time', dir: 'asc' },
  ...extra
})
const page = (extra: Partial<CallQuery> = {}) => listCalls(db, 's', query(extra))!
const ids = (extra: Partial<CallQuery> = {}) => page(extra).rows.map((r) => r.toolUseId)

describe('listCalls', () => {
  it('returns null for an unknown session', () => {
    expect(listCalls(db, 'nope', query())).toBeNull()
  })

  it('gives parallel calls the same response cost, shared by both, and never sums it', () => {
    turn(db, 'u1', 1)
    response(db, 'm1', 2, { cost: 500 })
    call(db, 't1', 'm1', { name: 'Edit' })
    call(db, 't2', 'm1', { name: 'Bash' })
    const p = page()
    expect(p.rows.map((r) => [r.sharedBy, r.responseCost.value])).toEqual([
      [2, 500],
      [2, 500]
    ])
    expect(p.responses).toMatchObject({ count: 1, unpriced: 0 })
    expect(p.responses.cost.value).toBe(500)
  })

  it('shows an unpriced response as not available with a reason, never 0', () => {
    response(db, 'm1', 2, { cost: null })
    call(db, 't1', 'm1')
    const r = page().rows[0]!
    expect(r.responseCost).toEqual({ value: null, label: 'estimated', reason: 'unpriced' })
    expect(page().responses).toMatchObject({ count: 1, unpriced: 1 })
    expect(page().responses.cost.value).toBeNull()
  })

  it('lets rejected beat errored and treats a NULL result as unknown', () => {
    response(db, 'm1', 2)
    call(db, 't1', 'm1', { error: 1, rejected: 1 })
    call(db, 't2', 'm1', { error: 1 })
    call(db, 't3', 'm1', { error: 0 })
    call(db, 't4', 'm1', { error: null })
    const outcome = Object.fromEntries(page().rows.map((r) => [r.toolUseId, r.outcome]))
    expect(outcome).toEqual({
      t1: 'rejected',
      t2: 'errored',
      t3: 'succeeded',
      t4: 'unknown'
    })
  })

  it('puts a call before the first prompt in the start group and numbers turns from 1', () => {
    response(db, 'm0', 0)
    call(db, 't0', 'm0')
    turn(db, 'u1', 5)
    turn(db, 'u2', 10)
    response(db, 'm2', 12)
    call(db, 't2', 'm2')
    const rows = page().rows
    expect(rows.map((r) => [r.turnId, r.turnNumber])).toEqual([
      [null, null],
      ['u2', 2]
    ])
  })

  it('ties a subagent call to the turn of its Agent call, nested too', () => {
    turn(db, 'u1', 1)
    turn(db, 'u2', 20)
    response(db, 'm1', 5)
    call(db, 't1', 'm1', { name: 'Agent' })
    run(db, 'x', 'Explore', 't1')
    response(db, 's1', 25, { agent: 'x' })
    call(db, 't2', 's1', { agent: 'x', name: 'Agent' })
    run(db, 'y', 'Plan', 't2')
    response(db, 's2', 30, { agent: 'y' })
    call(db, 't3', 's2', { agent: 'y', name: 'Bash' })
    const rows = Object.fromEntries(page().rows.map((r) => [r.toolUseId, r]))
    expect(rows.t2!.turnId).toBe('u1')
    expect(rows.t3!.turnId).toBe('u1')
    expect(rows.t3!.where).toEqual({ kind: 'subagent', agentId: 'y', agentType: 'Plan' })
  })

  it('gives the Agent call its run figures, separate from its response cost', () => {
    response(db, 'm1', 5, { cost: 300 })
    call(db, 't1', 'm1', { name: 'Agent' })
    run(db, 'x', 'Explore', 't1')
    response(db, 's1', 6, { agent: 'x', cost: 200 })
    call(db, 't2', 's1', { agent: 'x', error: 1 })
    const agent = page().rows.find((r) => r.toolUseId === 't1')!
    expect(agent.responseCost.value).toBe(300)
    expect(agent.run).toMatchObject({
      agentId: 'x',
      agentType: 'Explore',
      cost: { value: 200 },
      tokens: { value: 10 },
      toolCalls: 1,
      errored: { value: 1 }
    })
    expect(page().rows.find((r) => r.toolUseId === 't2')!.run).toBeNull()
  })

  it('names the MCP server', () => {
    response(db, 'm1', 5)
    call(db, 't1', 'm1', { name: 'mcp__docs__read' })
    expect(page().rows[0]).toMatchObject({ tool: 'mcp__docs__read', mcpServer: 'docs' })
  })

  it('combines filters with AND and matches the tool list with OR', () => {
    response(db, 'm1', 1)
    call(db, 'a', 'm1', { name: 'Edit', error: 1 })
    call(db, 'b', 'm1', { name: 'Bash', error: 1 })
    call(db, 'c', 'm1', { name: 'Edit', error: 0 })
    call(db, 'd', 'm1', { name: 'Read', error: 1, rejected: 1 })
    response(db, 's1', 2, { agent: 'x' })
    call(db, 'e', 's1', { name: 'Edit', error: 1, agent: 'x' })
    call(db, 'f', 'm1', { name: 'Agent' })
    run(db, 'x', null, 'f')
    expect(ids({ errors: true })).toEqual(['a', 'b', 'e'])
    expect(ids({ errors: true, tools: ['Edit'] })).toEqual(['a', 'e'])
    expect(ids({ tools: ['Edit', 'Bash'] })).toEqual(['a', 'b', 'c', 'e'])
    expect(ids({ subagents: true })).toEqual(['f', 'e'])
    expect(ids({ subagents: true, errors: true })).toEqual(['e'])
    expect(ids({ rejected: true })).toEqual(['d'])
    const p = page({ errors: true })
    expect(p.total).toBe(6)
    expect(p.toolCounts).toEqual([
      { tool: 'Agent', calls: 1 },
      { tool: 'Bash', calls: 1 },
      { tool: 'Edit', calls: 3 },
      { tool: 'Read', calls: 1 }
    ])
  })

  it('sorts by cost with unavailable costs last in both directions', () => {
    response(db, 'm1', 1, { cost: 100 })
    response(db, 'm2', 2, { cost: null })
    response(db, 'm3', 3, { cost: 300 })
    call(db, 'a', 'm1')
    call(db, 'b', 'm2')
    call(db, 'c', 'm3')
    expect(ids({ sort: { by: 'cost', dir: 'asc' } })).toEqual(['a', 'c', 'b'])
    expect(ids({ sort: { by: 'cost', dir: 'desc' } })).toEqual(['c', 'a', 'b'])
    expect(ids({ sort: { by: 'time', dir: 'desc' } })).toEqual(['c', 'b', 'a'])
  })

  it('counts each response once in the response summary', () => {
    response(db, 'm1', 1, { cost: 100 })
    response(db, 'm2', 2, { cost: 50 })
    response(db, 'm3', 3, { cost: null })
    call(db, 'a', 'm1', { error: 1 })
    call(db, 'b', 'm1', { error: 1 })
    call(db, 'c', 'm2', { error: 1 })
    call(db, 'd', 'm3', { error: 1 })
    const r = page({ errors: true }).responses
    expect(r.count).toBe(3)
    expect(r.cost.value).toBe(150)
    expect(r.unpriced).toBe(1)
  })

  it('uses the response time for a call with no time of its own', () => {
    response(db, 'm1', 7)
    call(db, 'a', 'm1')
    expect(page().rows[0]!.occurredAt).toBe('2026-12-01T10:07:00.000Z')
  })
})

describe('sessions:calls handler', () => {
  const withStatus = (status: ConsentState['status']): SettingsStore =>
    ({ getConsentState: () => ({ status }) }) as unknown as SettingsStore

  it('refuses without consent', () => {
    expect(handleSessionsCalls(query(), db, withStatus('revoked'))).toEqual({
      ok: false,
      error: 'no_consent'
    })
  })

  it('throws on an invalid query', () => {
    for (const bad of [
      null,
      'x',
      { ...query(), sessionId: '' },
      { ...query(), errors: 'yes' },
      { ...query(), tools: 'Edit' },
      { ...query(), tools: [1] },
      { ...query(), tools: ['x'.repeat(201)] },
      { ...query(), tools: Array.from({ length: 201 }, () => 'a') },
      { ...query(), sort: { by: 'name', dir: 'asc' } },
      { ...query(), sort: { by: 'cost', dir: 'up' } },
      { ...query(), sort: null }
    ])
      expect(() => parseCallQuery(bad)).toThrow('Invalid calls query')
    expect(() => handleSessionsCalls({}, db, withStatus('granted'))).toThrow()
  })

  it('returns not_found for an unknown session and the page for a known one', () => {
    const ok = withStatus('granted')
    expect(handleSessionsCalls(query({ sessionId: 'nope' }), db, ok)).toEqual({
      ok: false,
      error: 'not_found'
    })
    const r = handleSessionsCalls(query(), db, ok)
    expect(r.ok && r.data.total).toBe(0)
  })
})
