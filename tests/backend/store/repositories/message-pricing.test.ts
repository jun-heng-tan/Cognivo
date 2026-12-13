import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import {
  clearSessionCosts,
  createMessagePricingWriter,
  sessionIdsWithMessages,
  uncostedSessionIds
} from '../../../../src/main/store/repositories/message-pricing'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-pricing-repo-'))
  db = openStore(join(dir, 'cognivo.db'))
  const session = db.prepare(`INSERT INTO sessions (session_id, source_path) VALUES (?, 'p')`)
  const msg = db.prepare(
    `INSERT INTO api_messages (message_id, session_id, model, occurred_at, input_tokens, output_tokens, cost_status)
     VALUES (?, ?, 'claude-sonnet-5-5', '2026-10-30T10:00:00.000Z', 10, 5, ?)`
  )
  for (const id of ['s1', 's2', 's3']) session.run(id)
  msg.run('m1', 's1', null)
  msg.run('m2', 's1', 'priced')
  msg.run('m3', 's2', 'priced')
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const cost = (id: string) =>
  db
    .prepare(
      'SELECT priced_model, cost_status, derived_cost_micro_usd FROM api_messages WHERE message_id = ?'
    )
    .get(id)

describe('message pricing reads', () => {
  it('lists sessions with an uncosted message and sessions with any message', () => {
    expect(uncostedSessionIds(db)).toEqual(['s1'])
    expect(sessionIdsWithMessages(db).sort()).toEqual(['s1', 's2'])
  })
})

describe('createMessagePricingWriter', () => {
  it('reads only the uncosted messages of a session and writes their cost', () => {
    const w = createMessagePricingWriter(db)
    expect(w.uncosted('s1').map((r) => r.message_id)).toEqual(['m1'])
    expect(w.uncosted('s2')).toEqual([])
    w.writeCost('m1', { pricedModel: 'claude-sonnet-5-5', status: 'priced', cost: 42 })
    expect(cost('m1')).toEqual({
      priced_model: 'claude-sonnet-5-5',
      cost_status: 'priced',
      derived_cost_micro_usd: 42
    })
    expect(w.uncosted('s1')).toEqual([])
  })
})

describe('clearSessionCosts', () => {
  it('clears the cost of every message of the session and no other', () => {
    db.prepare(`UPDATE api_messages SET derived_cost_micro_usd = 7, priced_model = 'x'`).run()
    clearSessionCosts(db, 's1')
    expect(cost('m2')).toEqual({
      priced_model: null,
      cost_status: null,
      derived_cost_micro_usd: null
    })
    expect(cost('m3')).toMatchObject({ cost_status: 'priced', derived_cost_micro_usd: 7 })
  })
})
