import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import {
  createEnv,
  grantConsentAndSetUp,
  launchApp,
  removeEnv,
  root,
  type TestEnv
} from '../support'
import type {
  CallsResult,
  TranscriptFindResult,
  TranscriptTurnResult,
  TranscriptTurnsResult,
  TurnFiguresResult
} from '../../../src/shared/ipc-contract'

const ID = 'sess-tr'
let env: TestEnv
let mainFile: string
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-transcript-', { fixtures: false })
  const fx = join(root, 'tests/fixtures')
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
  const dated = (name: string): string =>
    readFileSync(join(fx, name), 'utf8').replaceAll('2026-10-01', day)
  const subs = join(env.project, ID, 'subagents')
  mkdirSync(subs, { recursive: true })
  mainFile = join(env.project, `${ID}.jsonl`)
  writeFileSync(mainFile, dated('transcript-2.1.308.jsonl'))
  writeFileSync(join(subs, 'agent-ag1.jsonl'), dated('transcript-subagent-2.1.308.jsonl'))
  writeFileSync(
    join(subs, 'agent-ag1.meta.json'),
    JSON.stringify({
      agentType: 'Explore',
      toolUseId: 'toolu_agent',
      description: 'SECRET_AGENT_META_DESC'
    })
  )
})
test.afterEach(() => {
  removeEnv(env)
})

type Api = {
  transcript: {
    turns: (q: unknown) => Promise<unknown>
    turn: (q: unknown) => Promise<unknown>
    find: (q: unknown) => Promise<unknown>
  }
  sessions: {
    turnFigures: (id: string) => Promise<unknown>
    calls: (q: unknown) => Promise<unknown>
  }
  consent: { revoke: () => Promise<unknown> }
  diagnostics: { info: () => Promise<unknown> }
}
const turns = (page: Page, offset = 0, limit = 100) =>
  page.evaluate(
    (q) =>
      (window as unknown as { api: Api }).api.transcript.turns(q) as Promise<TranscriptTurnsResult>,
    { sessionId: ID, offset, limit }
  )
const turn = (page: Page, turnId: string | null) =>
  page.evaluate(
    (q) =>
      (window as unknown as { api: Api }).api.transcript.turn(q) as Promise<TranscriptTurnResult>,
    { sessionId: ID, turnId }
  )
const find = (page: Page, query: string) =>
  page.evaluate(
    (q) =>
      (window as unknown as { api: Api }).api.transcript.find(q) as Promise<TranscriptFindResult>,
    { sessionId: ID, query }
  )

/** Every file under `dir` whose bytes contain the sentinel. */
function filesWithSecret(dir: string): string[] {
  const hits: string[] = []
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (readFileSync(p).includes('SECRET_')) hits.push(e.name)
    }
  }
  if (existsSync(dir)) walk(dir)
  return hits
}

test('Transcript reader: turns, one turn, find, a missing file and revoked consent, with no text left behind', async () => {
  test.setTimeout(120_000)
  const app = await launchApp(env, { COGNIVO_LOG_TO_FILE: '1' })
  let diagnostics: string
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    // The turns of the file are the stored turns, with the Session start group first.
    const figures = await page.evaluate(
      (id) =>
        (window as unknown as { api: Api }).api.sessions.turnFigures(
          id
        ) as Promise<TurnFiguresResult>,
      ID
    )
    if (!figures.ok) throw new Error('no figures')
    const stored = figures.data.rows.map((r) => r.turnId).filter((t) => t !== null)
    expect(stored).toEqual(['ut1', 'ut2', 'ut3'])

    const list = await turns(page)
    if (!list.ok || list.data.status !== 'ok') throw new Error('turns not ok')
    expect(list.data.total).toBe(4)
    expect(list.data.skippedLines).toBe(1)
    expect(list.data.turns.map((t) => t.turnId)).toEqual([null, ...stored])
    expect(list.data.turns[1].preview).toBe('SECRET_FIND first prompt')
    expect(list.data.turns[0].kinds).toEqual(expect.arrayContaining(['slash', 'injected']))
    expect(list.data.turns[2].kinds).toEqual(expect.arrayContaining(['compaction']))
    expect(list.data.turns[1].figures?.toolCalls).toBeGreaterThan(0)

    // One turn: entries in file order, a merged tool with its outcome and share.
    const one = await turn(page, 'ut1')
    if (!one.ok || one.data.status !== 'ok') throw new Error('turn not ok')
    const entries = one.data.content.entries
    expect(entries.map((e) => e.kind)).toEqual([
      'prompt',
      'thinking',
      'text',
      'tool',
      'tool',
      'notification',
      'tool',
      'injected',
      'text'
    ])
    const bash = entries.find((e) => e.kind === 'tool' && e.callKey === 'toolu_bash')
    expect(bash).toMatchObject({
      output: 'SECRET_BASH_FAIL',
      outcome: 'errored',
      sharedBy: 2
    })
    expect(entries.find((e) => e.kind === 'tool' && e.callKey === 'toolu_edit')).toMatchObject({
      outcome: 'rejected'
    })

    // The subagent's own entries come with the turn that called it.
    const two = await turn(page, 'ut2')
    if (!two.ok || two.data.status !== 'ok') throw new Error('turn not ok')
    const sub = two.data.content.entries.find((e) => e.kind === 'subagent')
    expect(sub).toMatchObject({ agentId: 'ag1', description: 'SECRET_AGENT_META_DESC' })
    expect(sub?.kind === 'subagent' && sub.entries?.map((e) => e.kind)).toEqual([
      'prompt',
      'tool',
      'text'
    ])

    // Find: the turns that contain the text, with counts.
    const found = await find(page, 'SECRET_FIND')
    expect(found).toEqual({
      ok: true,
      data: {
        status: 'ok',
        matches: [
          { turnId: 'ut1', count: 2, index: 1 },
          { turnId: 'ut3', count: 1, index: 3 }
        ]
      }
    })

    // While the app runs, the WAL is live too: neither it nor the database holds the text.
    const live = readdirSync(env.userData).filter((f) => f.startsWith('cognivo.db'))
    expect(live).toContain('cognivo.db-wal')
    for (const f of live) {
      expect(readFileSync(join(env.userData, f)).includes('SECRET_'), f).toBe(false)
    }

    // Nothing is read from a file that is gone, and the stored Calls still work.
    rmSync(mainFile)
    expect(await turns(page)).toEqual({
      ok: true,
      data: { status: 'missing', reason: 'file_missing' }
    })
    const calls = await page.evaluate(
      (id) =>
        (window as unknown as { api: Api }).api.sessions.calls({
          sessionId: id,
          errors: false,
          subagents: false,
          rejected: false,
          tools: [],
          sort: { by: 'time', dir: 'asc' }
        }) as Promise<CallsResult>,
      ID
    )
    expect(calls.ok && calls.data.total).toBeGreaterThan(0)

    // Consent revoked: the channels refuse.
    await page.evaluate(() => (window as unknown as { api: Api }).api.consent.revoke())
    expect(await turns(page)).toEqual({ ok: false, error: 'no_consent' })
    expect(await find(page, 'SECRET_FIND')).toEqual({ ok: false, error: 'no_consent' })
    diagnostics = JSON.stringify(
      await page.evaluate(() => (window as unknown as { api: Api }).api.diagnostics.info())
    )
  } finally {
    await app.close()
  }

  // Message text was only ever in memory: not in the database, its log, or the logs.
  expect(diagnostics).not.toContain('SECRET_')
  const store = readdirSync(env.userData).filter((f) => f.startsWith('cognivo.db'))
  expect(store).toContain('cognivo.db')
  for (const f of store) {
    expect(readFileSync(join(env.userData, f)).includes('SECRET_'), f).toBe(false)
  }
  expect(filesWithSecret(join(env.userData, 'logs'))).toEqual([])
  expect(existsSync(join(env.userData, 'logs'))).toBe(true)
})
