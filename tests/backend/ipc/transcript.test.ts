import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { handleDiagnosticsInfo } from '../../../src/main/ipc/diagnostics'
import {
  handleTranscriptFind,
  handleTranscriptTurn,
  handleTranscriptTurns
} from '../../../src/main/ipc/transcript'
import type { TranscriptDeps } from '../../../src/main/ipc/transcript'
import { createLogger } from '../../../src/main/logging/logger'
import { clearTranscripts, getTranscript } from '../../../src/main/domains/transcript/cache'
import { NO_TURN_FILTERS } from '../../../src/shared/turn-filter'
import { SESSION, createTranscriptEnv, settings } from '../domains/transcript/fixture'
import type { TranscriptEnv } from '../domains/transcript/fixture'

let env: TranscriptEnv
let deps: TranscriptDeps
beforeEach(() => {
  clearTranscripts()
  env = createTranscriptEnv()
  deps = { db: env.db, settings: settings(), sourceRoots: () => [env.root], log: env.log }
})
afterEach(() => env.cleanup())

describe('transcript handlers', () => {
  it('refuse without consent, before touching anything', async () => {
    const d = { ...deps, settings: settings('revoked') }
    const q = { sessionId: SESSION, offset: 0, limit: 10 }
    expect(await handleTranscriptTurns(q, d)).toEqual({ ok: false, error: 'no_consent' })
    expect(await handleTranscriptTurn({ sessionId: SESSION, turnId: null }, d)).toEqual({
      ok: false,
      error: 'no_consent'
    })
    expect(await handleTranscriptFind({ sessionId: SESSION, query: 'x' }, d)).toEqual({
      ok: false,
      error: 'no_consent'
    })
    expect(env.logged).toEqual([])
  })

  it('throw on invalid input', async () => {
    const bad = async (p: Promise<unknown>) => await expect(p).rejects.toThrow()
    const ok = { sessionId: SESSION, offset: 0, limit: 10 }
    for (const input of [
      null,
      'x',
      [],
      {},
      { ...ok, sessionId: '' },
      { ...ok, sessionId: 's'.repeat(201) },
      { ...ok, sessionId: 5 },
      { ...ok, offset: -1 },
      { ...ok, offset: 1.5 },
      { ...ok, offset: '0' },
      { ...ok, limit: 0 },
      { ...ok, limit: 501 },
      { ...ok, limit: 1.5 },
      { ...ok, filters: null },
      { ...ok, filters: [] },
      { ...ok, filters: { ...NO_TURN_FILTERS, errors: 'yes' } },
      { ...ok, filters: { ...NO_TURN_FILTERS, extra: true } },
      { ...ok, filters: { ...NO_TURN_FILTERS, tools: 'Bash' } },
      { ...ok, filters: { ...NO_TURN_FILTERS, tools: [5] } },
      { ...ok, filters: { ...NO_TURN_FILTERS, tools: ['x'.repeat(201)] } },
      { ...ok, filters: { ...NO_TURN_FILTERS, tools: Array(101).fill('Bash') } },
      { ...ok, filters: { prompts: true } }
    ])
      await bad(handleTranscriptTurns(input, deps))
    for (const input of [
      null,
      { sessionId: SESSION },
      { sessionId: SESSION, turnId: 5 },
      { sessionId: SESSION, turnId: 'x'.repeat(201) },
      { sessionId: 7, turnId: null }
    ])
      await bad(handleTranscriptTurn(input, deps))
    for (const input of [
      null,
      { sessionId: SESSION },
      { sessionId: SESSION, query: '' },
      { sessionId: SESSION, query: '   ' },
      { sessionId: SESSION, query: 'x'.repeat(201) },
      { sessionId: SESSION, query: 5 }
    ])
      await bad(handleTranscriptFind(input, deps))
  })

  it('does not repeat the input in the error', async () => {
    await expect(
      handleTranscriptFind({ sessionId: SESSION, query: 'SECRET_Q'.repeat(50) }, deps)
    ).rejects.toThrow(/^Invalid transcript query$/)
  })

  it('answers not_found for an unknown session and drops what was held for it', async () => {
    await handleTranscriptTurns({ sessionId: SESSION, offset: 0, limit: 5 }, deps)
    env.db.prepare('DELETE FROM sessions WHERE session_id = ?').run(SESSION)
    expect(await handleTranscriptTurns({ sessionId: SESSION, offset: 0, limit: 5 }, deps)).toEqual({
      ok: false,
      error: 'not_found'
    })
    expect(await handleTranscriptTurn({ sessionId: 'nope', turnId: null }, deps)).toEqual({
      ok: false,
      error: 'not_found'
    })
    expect(await handleTranscriptFind({ sessionId: 'nope', query: 'x' }, deps)).toEqual({
      ok: false,
      error: 'not_found'
    })
  })

  it('pages the turns with a total, the Session start group first', async () => {
    const page = async (offset: number, limit: number) => {
      const r = await handleTranscriptTurns({ sessionId: SESSION, offset, limit }, deps)
      if (!r.ok || r.data.status !== 'ok') throw new Error('not ok')
      return r.data
    }
    const first = await page(0, 2)
    expect(first.total).toBe(4)
    expect(first.skippedLines).toBe(1)
    expect(first.turns.map((t) => t.turnId)).toEqual([null, 'ut1'])
    expect(first.turns[1]).toMatchObject({ number: 1, preview: 'SECRET_FIND first prompt' })
    expect((await page(2, 500)).turns.map((t) => t.turnId)).toEqual(['ut2', 'ut3'])
    expect((await page(9, 5)).turns).toEqual([])
  })

  it('filters the whole session before paging, and reports matched, total and the tool counts', async () => {
    const run = async (filters: Partial<typeof NO_TURN_FILTERS>, offset = 0, limit = 10) => {
      const r = await handleTranscriptTurns(
        { sessionId: SESSION, offset, limit, filters: { ...NO_TURN_FILTERS, ...filters } },
        deps
      )
      if (!r.ok || r.data.status !== 'ok') throw new Error('not ok')
      return r.data
    }
    const errors = await run({ errors: true })
    expect(errors.turns.map((t) => t.turnId)).toEqual(['ut1'])
    expect(errors).toMatchObject({ total: 4, matched: 1 })
    const prompts = await run({ prompts: true })
    expect(prompts.turns.map((t) => t.turnId)).toEqual(['ut1', 'ut2', 'ut3'])
    // The offset counts matches, not turns.
    const second = await run({ prompts: true }, 1, 1)
    expect(second.turns.map((t) => t.turnId)).toEqual(['ut2'])
    expect(second.matched).toBe(3)
    expect((await run({ tools: ['Grep', 'Bash'] })).turns.map((t) => t.turnId)).toEqual([
      'ut1',
      'ut2'
    ])
    expect((await run({ slash: true })).turns.map((t) => t.turnId)).toEqual([null])
    expect((await run({ compaction: true, subagents: true })).turns.map((t) => t.turnId)).toEqual([
      'ut2'
    ])
    expect((await run({ errors: true, subagents: true })).matched).toBe(0)
    // Whole session, whatever the filters.
    expect(errors.toolCounts).toEqual([
      { tool: 'Agent', calls: 1 },
      { tool: 'Bash', calls: 1 },
      { tool: 'Edit', calls: 1 },
      { tool: 'Grep', calls: 1 },
      { tool: 'Read', calls: 1 },
      { tool: 'Write', calls: 1 }
    ])
  })

  it('without filters matched equals total', async () => {
    const r = await handleTranscriptTurns({ sessionId: SESSION, offset: 0, limit: 10 }, deps)
    if (!r.ok || r.data.status !== 'ok') throw new Error('not ok')
    expect(r.data).toMatchObject({ total: 4, matched: 4 })
  })

  it('returns one turn in file order, with its nested subagent entries', async () => {
    const r = await handleTranscriptTurn({ sessionId: SESSION, turnId: 'ut2' }, deps)
    if (!r.ok || r.data.status !== 'ok') throw new Error('not ok')
    const kinds = r.data.content.entries.map((e) => e.kind)
    expect(kinds).toEqual(['prompt', 'subagent', 'tool', 'compaction'])
    const sub = r.data.content.entries[1]
    expect(sub.kind === 'subagent' && sub.entries?.length).toBe(3)
    expect(await handleTranscriptTurn({ sessionId: SESSION, turnId: 'zzz' }, deps)).toEqual({
      ok: false,
      error: 'not_found'
    })
  })

  it('finds text per turn', async () => {
    const r = await handleTranscriptFind({ sessionId: SESSION, query: '  SECRET_find ' }, deps)
    expect(r).toEqual({
      ok: true,
      data: {
        status: 'ok',
        matches: [
          { turnId: 'ut1', count: 2, index: 1 },
          { turnId: 'ut3', count: 1, index: 3 }
        ]
      }
    })
  })

  it('finds only in turns that pass the filters, with the index in that filtered list', async () => {
    const find = async (filters: typeof NO_TURN_FILTERS) => {
      const r = await handleTranscriptFind(
        { sessionId: SESSION, query: 'SECRET_find', filters },
        deps
      )
      if (!r.ok || r.data.status !== 'ok') throw new Error('not ok')
      return r.data.matches
    }
    const errors = { ...NO_TURN_FILTERS, errors: true }
    expect(await find(errors)).toEqual([{ turnId: 'ut1', count: 2, index: 0 }])
    const prompts = { ...NO_TURN_FILTERS, prompts: true }
    const matches = await find(prompts)
    expect(matches).toEqual([
      { turnId: 'ut1', count: 2, index: 0 },
      { turnId: 'ut3', count: 1, index: 2 }
    ])
    // The index is the turn's position in the list transcript:turns pages over with the same filters.
    const list = await handleTranscriptTurns(
      { sessionId: SESSION, offset: 0, limit: 10, filters: prompts },
      deps
    )
    if (!list.ok || list.data.status !== 'ok') throw new Error('not ok')
    for (const m of matches) expect(list.data.turns[m.index].turnId).toBe(m.turnId)
    expect(await find({ ...NO_TURN_FILTERS, errors: true, subagents: true })).toEqual([])
  })

  it('throws on invalid filters in a find query', async () => {
    const q = { sessionId: SESSION, query: 'x' }
    for (const filters of [null, [], { ...NO_TURN_FILTERS, errors: 'yes' }, { prompts: true }])
      await expect(handleTranscriptFind({ ...q, filters }, deps)).rejects.toThrow()
  })

  it('passes a missing file through as a reason, with no rows', async () => {
    rmSync(env.mainFile)
    const expected = { ok: true, data: { status: 'missing', reason: 'file_missing' } }
    expect(await handleTranscriptTurns({ sessionId: SESSION, offset: 0, limit: 5 }, deps)).toEqual(
      expected
    )
    expect(await handleTranscriptTurn({ sessionId: SESSION, turnId: null }, deps)).toEqual(expected)
    expect(await handleTranscriptFind({ sessionId: SESSION, query: 'x' }, deps)).toEqual(expected)
  })
})

describe('privacy', () => {
  it('leaves no message text in any table, the database files, the logs or diagnostics', async () => {
    const logFile = join(env.dir, 'logs', 'app.log')
    const log = createLogger({ level: 'debug', filePath: logFile }).child('transcript')
    const d = { ...deps, log }
    await handleTranscriptTurns({ sessionId: SESSION, offset: 0, limit: 50 }, d)
    for (const turnId of [null, 'ut1', 'ut2', 'ut3'])
      await handleTranscriptTurn({ sessionId: SESSION, turnId }, d)
    await handleTranscriptFind({ sessionId: SESSION, query: 'SECRET_FIND' }, d)
    // A failure path too: the file disappears, then the build is asked again.
    clearTranscripts()
    rmSync(env.mainFile)
    await handleTranscriptTurns({ sessionId: SESSION, offset: 0, limit: 50 }, d)

    const tables = env.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as { name: string }[]
    for (const t of tables) {
      expect(JSON.stringify(env.db.prepare(`SELECT * FROM ${t.name}`).all())).not.toContain(
        'SECRET_'
      )
    }
    const dbPath = join(env.dir, 'test.db')
    for (const f of [dbPath, `${dbPath}-wal`]) {
      if (existsSync(f)) expect(readFileSync(f).includes('SECRET_')).toBe(false)
    }
    expect(existsSync(logFile)).toBe(true)
    expect(readFileSync(logFile, 'utf8')).toContain('transcript.build')
    expect(readFileSync(logFile, 'utf8')).not.toContain('SECRET_')
    expect(readFileSync(logFile, 'utf8')).not.toContain(env.dir)
    expect(
      JSON.stringify(
        handleDiagnosticsInfo({ logFolder: join(env.dir, 'logs'), appVersion: '1', readDb: env.db })
      )
    ).not.toContain('SECRET_')
    // The build itself still works afterwards (guards the test against passing because nothing ran).
    expect((await getTranscript(env.db, SESSION, [env.root], log)).status).toBe('missing')
  })
})
