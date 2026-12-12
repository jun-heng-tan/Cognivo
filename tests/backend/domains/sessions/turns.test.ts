import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { turnFigures } from '../../../../src/main/domains/sessions/turns'
import { handleSessionsTurnFigures } from '../../../../src/main/ipc/sessions'
import type { ConsentState } from '../../../../src/shared/ipc-contract'
import type { SettingsStore } from '../../../../src/main/domains/settings/settings-store'
import { openStore } from '../../../../src/main/store/connection'
import { call, compaction, response, run, seedSession, turn } from './fixture'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-turns-'))
  db = openStore(join(dir, 't.db'))
  seedSession(db)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const rows = () => turnFigures(db, 's')!.rows

describe('turnFigures', () => {
  it('returns null for an unknown session', () => {
    expect(turnFigures(db, 'nope')).toBeNull()
  })

  it('sums tokens and cost per turn, subagents included', () => {
    turn(db, 'u1', 1, 90_000)
    turn(db, 'u2', 10)
    response(db, 'm1', 2, { cost: 300 })
    call(db, 't1', 'm1', { name: 'Agent' })
    run(db, 'x', 'Explore', 't1')
    response(db, 's1', 15, { agent: 'x', cost: 200 })
    response(db, 'm2', 12, { cost: 50 })
    const [a, b] = rows()
    expect([a!.number, a!.cost.value, a!.tokens.value]).toEqual([1, 500, 20])
    expect([b!.number, b!.cost.value, b!.tokens.value]).toEqual([2, 50, 10])
    expect(a!.durationMs).toEqual({ value: 90_000, label: 'measured' })
    expect(b!.durationMs).toMatchObject({ value: null, reason: 'not_recorded' })
    expect(a!.subagentRuns).toEqual([{ agentId: 'x', agentType: 'Explore' }])
    expect(b!.subagentRuns).toEqual([])
  })

  it('counts errored tools and their response cost once per response', () => {
    turn(db, 'u1', 1)
    response(db, 'm1', 2, { cost: 400 })
    call(db, 't1', 'm1', { name: 'Edit', error: 1 })
    call(db, 't2', 'm1', { name: 'Bash', error: 1 })
    call(db, 't3', 'm1', { name: 'Read', error: 0 })
    response(db, 'm2', 3, { cost: null })
    call(db, 't4', 'm2', { name: 'Edit', error: 1 })
    const r = rows()[0]!
    expect(r.toolCalls).toBe(4)
    expect(r.tools).toEqual([
      { name: 'Edit', calls: 2 },
      { name: 'Bash', calls: 1 },
      { name: 'Read', calls: 1 }
    ])
    expect(r.erroredCalls).toBe(3)
    expect(r.erroredTools).toEqual(['Edit', 'Bash'])
    expect(r.erroredCost.value).toBe(400)
  })

  it('has no errored cost for a turn with no errored call; a rejected call is not errored', () => {
    turn(db, 'u1', 1)
    response(db, 'm1', 2)
    call(db, 't1', 'm1')
    call(db, 't2', 'm1', { error: 1, rejected: 1 })
    expect(rows()[0]!.erroredCost).toMatchObject({ value: null, reason: 'no_errored_calls' })
    expect(rows()[0]!.erroredTools).toEqual([])
    expect(rows()[0]!.erroredCalls).toBe(0)
  })

  it('lists skills and flags a compaction', () => {
    turn(db, 'u1', 1)
    turn(db, 'u2', 10)
    response(db, 'm1', 2, { skill: 'debugging' })
    compaction(db, 'c1', 'u2')
    const [a, b] = rows()
    expect(a!.skills).toEqual(['debugging'])
    expect([a!.hasCompaction, b!.hasCompaction]).toEqual([false, true])
  })

  it('puts earlier work in a start group, only when something lands there', () => {
    turn(db, 'u1', 5)
    expect(rows().map((r) => r.turnId)).toEqual(['u1'])
    response(db, 'm0', 1, { cost: 70 })
    call(db, 't0', 'm0')
    const r = rows()
    expect(r.map((x) => [x.turnId, x.number, x.promptedAt])).toEqual([
      [null, null, null],
      ['u1', 1, '2026-12-01T10:05:00.000Z']
    ])
    expect(r[0]!.cost.value).toBe(70)
    expect(r[0]!.durationMs.reason).toBe('session_start')
  })

  it('keeps a compaction with no turn in the start group', () => {
    turn(db, 'u1', 40)
    compaction(db, 'c1', null)
    expect(rows()[0]).toMatchObject({ turnId: null, hasCompaction: true })
  })
})

describe('sessions:turn-figures handler', () => {
  const withStatus = (status: ConsentState['status']): SettingsStore =>
    ({ getConsentState: () => ({ status }) }) as unknown as SettingsStore

  it('refuses without consent, rejects a bad id, and reports an unknown session', () => {
    expect(handleSessionsTurnFigures('s', db, withStatus('revoked'))).toEqual({
      ok: false,
      error: 'no_consent'
    })
    expect(() => handleSessionsTurnFigures(42, db, withStatus('granted'))).toThrow()
    expect(() => handleSessionsTurnFigures('', db, withStatus('granted'))).toThrow()
    expect(handleSessionsTurnFigures('nope', db, withStatus('granted'))).toEqual({
      ok: false,
      error: 'not_found'
    })
    expect(handleSessionsTurnFigures('s', db, withStatus('granted')).ok).toBe(true)
  })
})
