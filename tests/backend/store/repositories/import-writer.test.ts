import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type Database from 'better-sqlite3'
import { openStore } from '../../../../src/main/store/connection'
import { createImportWriter } from '../../../../src/main/store/repositories/import-writer'

let dir: string
let db: Database.Database
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-import-writer-'))
  db = openStore(join(dir, 'cognivo.db'))
})
afterEach(() => {
  vi.restoreAllMocks()
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

const message = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  messageId: 'm1',
  sessionId: 's1',
  agentId: null,
  model: 'claude-x',
  occurredAt: '2026-01-01T00:00:00.000Z',
  input: 10,
  output: 5,
  cc5m: null,
  cc1h: null,
  cc: null,
  cacheRead: null,
  thinking: null,
  webSearch: null,
  webFetch: null,
  stopReason: null,
  effort: null,
  skill: null,
  mcpServer: null,
  requestId: null,
  speed: null,
  serviceTier: null,
  inferenceGeo: null,
  claudeVersion: null,
  ...over
})

describe('createImportWriter', () => {
  it('prepares every statement once, not per call', () => {
    const spy = vi.spyOn(db, 'prepare')
    const writer = createImportWriter(db)
    const prepared = spy.mock.calls.length
    expect(prepared).toBeGreaterThan(15)

    for (let i = 0; i < 5; i++) {
      writer.ensureSession({ sessionId: 's1', path: 'p' })
      writer.upsertMessage(message({ messageId: `m${i}` }))
      writer.messageExists(`m${i}`)
      writer.sessionActivity('s1')
      writer.getSource('p')
      writer.checkpoint({ path: 'p', bytesRead: i, errorCount: 0 })
    }
    expect(spy.mock.calls.length).toBe(prepared)
  })

  it('clears the stored cost only when a price input changes', () => {
    const writer = createImportWriter(db)
    writer.ensureSession({ sessionId: 's1', path: 'p' })
    writer.upsertMessage(message())
    const priced = (): unknown =>
      db
        .prepare(
          `SELECT cost_status, derived_cost_micro_usd FROM api_messages WHERE message_id = 'm1'`
        )
        .get()
    const setCost = (): void => {
      db.prepare(
        `UPDATE api_messages SET cost_status = 'priced', derived_cost_micro_usd = 42 WHERE message_id = 'm1'`
      ).run()
    }

    setCost()
    writer.upsertMessage(message())
    expect(priced()).toEqual({ cost_status: 'priced', derived_cost_micro_usd: 42 })

    writer.upsertMessage(message({ input: 3 }))
    expect(priced()).toEqual({ cost_status: 'priced', derived_cost_micro_usd: 42 })

    writer.upsertMessage(message({ input: 99 }))
    expect(priced()).toEqual({ cost_status: null, derived_cost_micro_usd: null })

    setCost()
    writer.upsertMessage(message({ input: 99, speed: 'fast' }))
    expect(priced()).toEqual({ cost_status: null, derived_cost_micro_usd: null })
  })
})
