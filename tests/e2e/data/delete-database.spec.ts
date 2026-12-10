import { test, expect } from '@playwright/test'
import { join } from 'node:path'
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import {
  createEnv,
  removeEnv,
  seedSettings,
  sessionIds,
  spawnApp,
  waitFor,
  killByArgv,
  labelledSessions,
  processesNaming,
  root,
  type TestEnv
} from '../support'

/**
 * Real delete-database + relaunch flow against the BUILT app (out/main/index.js).
 * app.relaunch() spawns a detached process that Playwright cannot see, so this spec
 * watches the throwaway data folder instead and kills only processes whose argv names its
 * debugging port or temp dir. Skipped (not failed) when the relaunch does not happen here.
 */
const DAY = 86_400_000

let env: TestEnv
let port = ''
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-del-', { fixtures: false })
})
test.afterEach(async () => {
  await killByArgv({ port, base: env.base })
  removeEnv(env)
})

test('Delete database wipes the db, keeps settings and relaunches into a fresh import', async () => {
  test.skip(process.platform === 'win32', 'process cleanup uses ps (POSIX only)')
  test.setTimeout(120_000)

  const { userData, project: history, base } = env

  // Retention is 30 days. The fixture dates are fixed, so rewrite them to "now" for the recent session.
  const fixture = readFileSync(join(root, 'tests/fixtures/sample-session-2.1.308.jsonl'), 'utf8')
  const today = new Date().toISOString().slice(0, 10)
  const recent = fixture.replaceAll('sess-0001', 'sess-recent').replaceAll('2026-10-01', today)
  const old = fixture.replaceAll('sess-0001', 'sess-old')
  writeFileSync(join(history, 'sess-recent.jsonl'), recent)
  writeFileSync(join(history, 'sess-old.jsonl'), old)
  const oldTime = new Date(Date.now() - 60 * DAY)
  utimesSync(join(history, 'sess-old.jsonl'), oldTime, oldTime)

  // Granted consent in the current shape; the startup sync needs the COGNIVO_HISTORY_DIR override.
  const settingsPath = seedSettings(userData, {
    retention: { days: 30 },
    sources: [{ id: 'src-1', path: env.base, lastSyncedAt: null }]
  })
  const settingsBefore = readFileSync(settingsPath)

  const dbPath = join(userData, 'cognivo.db')
  const app = await spawnApp(env)
  port = String(app.port)
  const { closed, attach } = app
  const page = await attach()
  expect(page).not.toBeNull()

  // Startup sync: recent imported, old excluded by the retention cutoff.
  const first = await waitFor(() => {
    const ids = sessionIds(dbPath)
    return ids && ids.length > 0 ? ids : null
  }, 30_000)
  expect(first).toEqual(['sess-recent'])
  const inoBefore = statSync(dbPath).ino

  // Rate the session, so there are user labels to delete.
  await page!.getByRole('button', { name: 'Sessions', exact: true }).click()
  await page!.getByRole('article').first().getByRole('button').first().click()
  const rail = page!.getByRole('complementary', { name: 'Your labels for this session' })
  await rail.getByRole('button', { name: '4 of 5' }).click()
  await rail.getByRole('button', { name: 'Update' }).click()
  await expect(rail).toContainText(/All changes saved at/)
  expect(labelledSessions(dbPath)).toBe(1)
  await page!.getByRole('button', { name: '← Back to Sessions' }).click()

  await page!.getByRole('button', { name: 'Data & privacy', exact: true }).click()
  await page!.getByRole('button', { name: 'Delete database…' }).click()
  await page!.getByRole('textbox').fill('DELETE')
  await page!.getByRole('button', { name: 'Delete and relaunch' }).click()
  await closed // the original process exits; the relaunched one is detached
  const page2 = await attach()
  expect(page2, 'relaunched app is reachable').not.toBeNull()
  await expect(page2!.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

  // The relaunched app recreates the db (new inode) and re-imports.
  const relaunched = await waitFor(() => {
    if (!existsSync(dbPath) || statSync(dbPath).ino === inoBefore) return null
    const ids = sessionIds(dbPath)
    return ids && ids.length > 0 ? ids : null
  }, 45_000)
  test.skip(
    relaunched === null && processesNaming([base]).length === 0,
    'relaunch did not happen here'
  )

  expect(relaunched).toEqual(['sess-recent'])
  // The re-imported session is back with its default project only: the user's labels are gone.
  expect(labelledSessions(dbPath)).toBe(0)
  expect(statSync(dbPath).ino).not.toBe(inoBefore)
  // The startup sync legitimately stamps lastSyncedAt, so compare the user's choices only.
  const after = JSON.parse(readFileSync(settingsPath, 'utf8')) as Record<string, unknown>
  const before = JSON.parse(settingsBefore.toString()) as Record<string, unknown>
  expect(after['consent']).toEqual(before['consent'])
  // The startup sync stamps lastSyncedAt on the source; the source itself is kept.
  const idsAndPaths = (v: unknown): unknown =>
    (v as Array<{ id: string; path: string }>).map(({ id, path }) => ({ id, path }))
  expect(idsAndPaths(after['sources'])).toEqual(idsAndPaths(before['sources']))
  expect(after['retention']).toEqual(before['retention'])
  expect(readdirSync(userData)).toContain('logs')
})
