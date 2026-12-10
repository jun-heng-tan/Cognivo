import { test, expect, type ElectronApplication } from '@playwright/test'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createEnv, grantConsentAndSetUp, launchApp, removeEnv, type TestEnv } from '../support'

const SECRETS = ['SECRET_', 'hello world', '/home/test', 'My SECRET Dir', 'not json']

function setup(): TestEnv {
  const env = createEnv('cognivo-log-e2e-')
  const project = env.project
  const line = (o: object): string => JSON.stringify(o)
  writeFileSync(
    join(project, 'sess-0002.jsonl'),
    [
      line({
        type: 'user',
        uuid: 'p1',
        timestamp: '2026-10-01T10:00:00.000Z',
        sessionId: 'sess-0002',
        version: '2.1.308',
        cwd: '/home/test/SECRET_DIR/proj',
        message: { role: 'user', content: 'SECRET_PROMPT_TEXT in /home/test/My SECRET Dir/x' }
      }),
      line({
        type: 'assistant',
        uuid: 'p2',
        parentUuid: 'p1',
        timestamp: '2026-10-01T10:00:01.000Z',
        sessionId: 'sess-0002',
        version: '2.1.308',
        message: {
          id: 'msg_S',
          model: 'claude-sonnet-5-5',
          content: [{ type: 'text', text: 'SECRET_REPLY_TEXT' }],
          usage: { input_tokens: 1, output_tokens: 1 }
        }
      })
    ].join('\n') + '\n'
  )
  writeFileSync(
    join(project, 'corrupt.jsonl'),
    'hello world this is not json SECRET_CORRUPT_TEXT\n{"broken": SECRET_CORRUPT_TEXT\n'
  )
  return env
}

function launch(env: TestEnv, extra: Record<string, string> = {}): Promise<ElectronApplication> {
  return launchApp(env, { COGNIVO_LOG_TO_FILE: '1', ...extra })
}

function readLogLines(env: TestEnv): string[] {
  const dir = join(env.userData, 'logs')
  const files = readdirSync(dir).filter((f) => /^app(\.\d+)?\.log$/.test(f))
  expect(files).toContain('app.log')
  return files.flatMap((f) =>
    readFileSync(join(dir, f), 'utf8')
      .split('\n')
      .filter((l) => l.length > 0)
  )
}

function parse(lines: string[]): Array<Record<string, unknown>> {
  return lines.map((l) => JSON.parse(l) as Record<string, unknown>)
}

function expectNoLeaks(env: TestEnv, lines: string[]): void {
  const forbidden = [...SECRETS, env.base, env.userData, homedir()]
  for (const l of lines) for (const f of forbidden) expect(l, `leak of ${f}`).not.toContain(f)
}

async function importAndQuit(env: TestEnv, extra: Record<string, string> = {}, hostile = false) {
  const app = await launch(env, extra)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByRole('status')).toContainText(/Last synced/, {
      timeout: 20_000
    })
    if (hostile) {
      await page.evaluate(async () => {
        const w = window as unknown as {
          api: { log: { write: (r: unknown) => Promise<void> } }
        }
        await w.api.log.write({
          level: 'info',
          event: 'renderer.hostile',
          fields: {
            text: 'SECRET_RENDERER_TEXT free text',
            path: '/home/test/SECRET_DIR/proj',
            n: 1
          }
        })
        await w.api.log.write({
          level: 'info',
          event: 'SECRET_RENDERER_TEXT with spaces',
          fields: { a: 'SECRET_RENDERER_TEXT' }
        })
        const many: Record<string, string> = {}
        for (let i = 0; i < 20; i++) many[`k${i}`] = 'SECRET_RENDERER_TEXT'
        await w.api.log.write({ level: 'info', event: 'renderer.many', fields: many })
        await w.api.log.write({ level: 'info', event: 'renderer.test', fields: { count: 42 } })
      })
    }
  } finally {
    await app.close()
  }
}

let env: TestEnv
test.beforeEach(() => {
  env = setup()
})
test.afterEach(() => {
  removeEnv(env)
})

test('import writes structured events and never leaks content', async () => {
  await importAndQuit(env)
  const lines = readLogLines(env)
  const recs = parse(lines)
  for (const r of recs) {
    for (const k of ['t', 'level', 'area', 'event']) expect(r[k], k).toBeTruthy()
  }
  const events = new Set(recs.map((r) => r.event))
  for (const e of [
    'app.start',
    'store.open',
    'consent.grant',
    'import.start',
    'worker.start',
    'worker.done',
    'import.done',
    'app.quit'
  ])
    expect(events.has(e), e).toBe(true)
  const done = recs.find((r) => r.event === 'import.done')
  expect(done?.error_lines as number).toBeGreaterThanOrEqual(2)
  expectNoLeaks(env, lines)
})

test('hostile renderer log calls are dropped, legit ones land', async () => {
  await importAndQuit(env, {}, true)
  const lines = readLogLines(env)
  expectNoLeaks(env, lines)
  const recs = parse(lines)
  const legit = recs.find((r) => r.event === 'renderer.test')
  expect(legit).toMatchObject({ area: 'renderer', count: 42 })
  expect(recs.some((r) => r.event === 'renderer.many')).toBe(false)
})

test('debug events appear only when the level is debug', async () => {
  await importAndQuit(env, { COGNIVO_LOG_LEVEL: 'info' })
  const info = parse(readLogLines(env))
  expect(info.some((r) => r.event === 'import.progress')).toBe(false)
  expect(info.some((r) => r.event === 'import.done')).toBe(true)
  rmSync(join(env.userData, 'logs'), { recursive: true, force: true })
  rmSync(join(env.userData, 'cognivo.db'), { force: true })
  rmSync(join(env.userData, 'settings.json'), { force: true })

  await importAndQuit(env, { COGNIVO_LOG_LEVEL: 'debug' })
  const dbg = parse(readLogLines(env))
  expect(dbg.some((r) => r.event === 'import.progress')).toBe(true)
})
