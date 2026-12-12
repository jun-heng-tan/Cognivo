import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import {
  subagentRunsOfSessions,
  toolErrorCounts,
  toolEventsOfSessions
} from '../../../../src/main/store/repositories/activity'
import { responsesOfSessions } from '../../../../src/main/store/repositories/api-messages'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-activity-repo-'))
  db = openStore(join(dir, 'cognivo.db'))
  for (const id of ['a', 'b', 'c'])
    db.prepare("INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')").run(id)
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const T = (m: number): string => `2026-10-30T10:${String(m).padStart(2, '0')}:00.000Z`
function response(id: string, session: string, at: string, agent: string | null = null): void {
  db.prepare(
    `INSERT INTO api_messages (message_id, session_id, agent_id, model, occurred_at, skill, input_tokens,
       output_tokens, cache_read_tokens, cache_creation_tokens, cost_status, derived_cost_micro_usd)
     VALUES (?, ?, ?, 'claude-opus-5-5', ?, NULL, 1, 2, 3, 4, 'priced', 50)`
  ).run(id, session, agent, at)
}
function call(
  id: string,
  session: string,
  message: string,
  error: 0 | 1 | null,
  at: string | null
): void {
  db.prepare(
    `INSERT INTO tool_events (tool_use_id, message_id, session_id, tool_name, is_error, occurred_at, skill_name)
     VALUES (?, ?, ?, 'Read', ?, ?, 'sk')`
  ).run(id, message, session, error, at)
}

describe('batched session readers', () => {
  it('reads responses of the given sessions only, by session then time, with the per-session columns', () => {
    response('m2', 'a', T(5))
    response('m1', 'a', T(1))
    response('m3', 'b', T(0))
    response('m4', 'c', T(0))
    const rows = responsesOfSessions(db, ['b', 'a'])
    expect(rows.map((r) => [r.session_id, r.message_id])).toEqual([
      ['a', 'm1'],
      ['a', 'm2'],
      ['b', 'm3']
    ])
    expect(rows[0]).toMatchObject({
      input_tokens: 1,
      output_tokens: 2,
      cache_read_tokens: 3,
      cache_creation_tokens: 4,
      cost_status: 'priced',
      derived_cost_micro_usd: 50,
      occurred_at: T(1)
    })
    expect(responsesOfSessions(db, [])).toEqual([])
  })

  it('reads tool calls and subagent runs of the given sessions', () => {
    response('m1', 'a', T(1))
    response('m2', 'b', T(1))
    call('t1', 'a', 'm1', 0, T(1))
    call('t2', 'b', 'm2', 1, T(1))
    db.prepare(
      "INSERT INTO subagent_runs (agent_id, session_id, agent_type, tool_use_id) VALUES ('x', 'a', 'Explore', 't1')"
    ).run()
    db.prepare(
      "INSERT INTO subagent_runs (agent_id, session_id, agent_type, tool_use_id) VALUES ('y', 'b', NULL, NULL)"
    ).run()
    expect(
      toolEventsOfSessions(db, ['a']).map((t) => [t.session_id, t.tool_use_id, t.skill_name])
    ).toEqual([['a', 't1', 'sk']])
    expect(
      subagentRunsOfSessions(db, ['a', 'b'])
        .map((r) => [r.session_id, r.agent_id, r.agent_type])
        .sort()
    ).toEqual([
      ['a', 'x', 'Explore'],
      ['b', 'y', null]
    ])
  })

  it('takes far more ids than SQLite allows bound variables', () => {
    response('m1', 'a', T(1))
    const ids = Array.from({ length: 40_000 }, (_, i) => `id${i}`)
    expect(responsesOfSessions(db, [...ids, 'a'])).toHaveLength(1)
  })
})

describe('toolErrorCounts', () => {
  it('counts known outcomes in range, all sessions or only the given ones', () => {
    response('m1', 'a', T(1))
    response('m2', 'b', T(1))
    call('t1', 'a', 'm1', 1, T(1))
    call('t2', 'a', 'm1', 0, T(2))
    call('t3', 'a', 'm1', null, T(2)) // unknown outcome
    call('t4', 'a', 'm1', 1, null) // no time
    call('t5', 'b', 'm2', 1, T(3))
    call('t6', 'a', 'm1', 1, '2026-10-31T00:00:00.000Z') // out of range
    const p = { lo: T(0), hi: T(59) }
    expect(toolErrorCounts(db, p)).toEqual({ n: 3, errs: 2 })
    expect(toolErrorCounts(db, p, ['a'])).toEqual({ n: 2, errs: 1 })
    expect(toolErrorCounts(db, p, ['c'])).toEqual({ n: 0, errs: null })
  })
})
