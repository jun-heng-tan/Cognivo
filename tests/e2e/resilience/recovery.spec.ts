import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import {
  createEnv,
  removeEnv,
  seedSettings,
  spawnApp,
  killByArgv,
  root,
  sleep,
  type TestEnv
} from '../support'

/**
 * Recovery screen, one test per recovery code, against the BUILT app and throwaway temp dirs.
 * Reset relaunches the app, so every test uses the spawn + CDP pattern from the delete spec.
 */
const req = createRequire(join(root, 'package.json'))

/** Runs a script under the Electron binary in plain-Node mode (matches better-sqlite3's ABI). */
function sqlite(dbPath: string, sql: string): void {
  const script = `
    const D = require(${JSON.stringify(req.resolve('better-sqlite3'))});
    const db = new D(${JSON.stringify(dbPath)});
    db.exec(${JSON.stringify(sql)});
    db.close();`
  execFileSync(req('electron') as string, ['-e', script], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    stdio: 'ignore'
  })
}

function dbState(dbPath: string): { userVersion: number; marker: number } {
  const script = `
    const D = require(${JSON.stringify(req.resolve('better-sqlite3'))});
    const db = new D(${JSON.stringify(dbPath)}, { readonly: true });
    console.log(JSON.stringify({ userVersion: db.pragma('user_version', { simple: true }),
      marker: db.prepare('SELECT x FROM marker').get().x }));`
  const out = execFileSync(req('electron') as string, ['-e', script], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore']
  })
  return JSON.parse(out.trim().split('\n').pop() as string)
}

function logText(userData: string): string {
  const dir = join(userData, 'logs')
  if (!existsSync(dir)) return ''
  return readdirSync(dir)
    .map((f) => readFileSync(join(dir, f), 'utf8'))
    .join('\n')
}

let env: TestEnv
let port = ''
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-rec-', { fixtures: false })
  port = ''
})
test.afterEach(async () => {
  await killByArgv({ port, base: env.base })
  removeEnv(env)
})

const SETTINGS = { retention: { days: 30 } }

async function expectRecoveryUi(page: Page, code: string): Promise<string> {
  await expect(page.getByText(code, { exact: true })).toBeVisible()
  // No normal UI.
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Data & privacy' })).toHaveCount(0)
  await expect(page.getByRole('navigation')).toHaveCount(0)
  const text = await page.locator('body').innerText()
  // No raw error text or paths.
  expect(text).not.toContain(env.base)
  expect(text).not.toMatch(/cognivo\.db/i)
  expect(text).not.toMatch(/SQLITE|UNIQUE|already exists|Error:|\bat .*\(.*:\d+/i)
  expect(text).not.toMatch(/\/(tmp|var|Users)\//)
  return text
}

async function expectApiWorks(page: Page): Promise<void> {
  const r = await page.evaluate(async () => {
    const api = (window as unknown as { api: Record<string, any> }).api // eslint-disable-line @typescript-eslint/no-explicit-any
    await api.log.write({ level: 'info', event: 'e2e.recovery', fields: {} })
    const consent = await api.consent.get()
    const boot = await api.boot.get()
    return { consent: consent.status, state: boot.state }
  })
  expect(r.state).toBe('recovery')
  expect(r.consent).toBe('granted')
}

async function expectSettingsKept(userData: string): Promise<void> {
  const s = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  expect(s['consent'].status).toBe('granted')
  expect(s['retention']).toEqual({ days: 30 })
  expect(s['sources']).toEqual([])
  expect(readdirSync(userData)).toContain('logs')
}

/** Reset database and relaunch -> confirm -> relaunched app shows the normal UI on a fresh db. */
async function resetAndExpectNormal(
  app: Awaited<ReturnType<typeof spawnApp>>,
  page: Page,
  dbPath: string,
  inoBefore: number
): Promise<void> {
  await page.getByRole('button', { name: 'Reset database and relaunch' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Deleted')
  await expect(dialog).toContainText('Kept')
  await dialog.getByRole('button', { name: 'Reset and relaunch' }).click()
  await app.closed
  const page2 = await app.attach()
  expect(page2, 'relaunched app is reachable').not.toBeNull()
  await expect(page2!.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
  expect(statSync(dbPath).isFile()).toBe(true)
  expect(statSync(dbPath).ino).not.toBe(inoBefore)
  await expect(page2!.getByText(/DB_[A-Z_]+/)).toHaveCount(0)
}

test.describe('recovery screen', () => {
  test.skip(process.platform === 'win32', 'process cleanup uses ps (POSIX only)')
  test.setTimeout(120_000)

  test('newer_version: no normal UI, Quit leaves the db untouched, Reset recovers', async () => {
    const dbPath = join(env.userData, 'cognivo.db')
    seedSettings(env.userData, SETTINGS)
    sqlite(
      dbPath,
      'PRAGMA user_version = 999; CREATE TABLE marker(x); INSERT INTO marker VALUES (1);'
    )
    const bytes = readFileSync(dbPath)
    expect(dbState(dbPath).userVersion).toBe(999)

    // Quit path.
    const app = await spawnApp(env)
    port = String(app.port)
    const page = await app.attach()
    expect(page).not.toBeNull()
    const text = await expectRecoveryUi(page!, 'DB_NEWER_VERSION')
    expect(text).toContain('Reset database and relaunch')
    await expect(page!.getByRole('button', { name: 'Quit' })).toBeVisible()
    await expectApiWorks(page!)

    // Settings pages are not reachable: no way to navigate, and the API refuses db channels.
    await expect(page!.getByRole('link')).toHaveCount(0)
    const hash = await page!.evaluate(() => {
      location.hash = '#/settings'
      return document.body.innerText
    })
    expect(hash).toContain('DB_NEWER_VERSION')
    expect(hash).not.toContain('Data & privacy')

    // The real error is only in the log file.
    const log = logText(env.userData)
    expect(log).toContain('boot.newer_version')
    expect(text).not.toContain('boot.newer_version')

    await page!.getByRole('button', { name: 'Quit' }).click()
    // Quit may ask for confirmation in future; today it exits directly.
    await Promise.race([app.closed, sleep(15_000)])
    expect(app.child.exitCode !== null || app.child.signalCode !== null, 'app exited').toBe(true)
    // An older app must never modify a newer database: the version check runs before any pragma.
    expect(readFileSync(dbPath).equals(bytes)).toBe(true)
    expect(dbState(dbPath)).toEqual({ userVersion: 999, marker: 1 })

    // Reset path.
    const app2 = await spawnApp(env)
    port = String(app2.port)
    const page2 = await app2.attach()
    expect(page2).not.toBeNull()
    await expectRecoveryUi(page2!, 'DB_NEWER_VERSION')
    const ino = statSync(dbPath).ino
    await resetAndExpectNormal(app2, page2!, dbPath, ino)
    await expectSettingsKept(env.userData)
  })

  test('cannot_open: db path is a directory, no Quit, reset fails visibly', async () => {
    const dbPath = join(env.userData, 'cognivo.db')
    seedSettings(env.userData, SETTINGS)
    mkdirSync(dbPath)

    const app = await spawnApp(env)
    port = String(app.port)
    const page = await app.attach()
    expect(page).not.toBeNull()
    const text = await expectRecoveryUi(page!, 'DB_OPEN_FAILED')
    expect(text).not.toContain('Quit')
    await expect(page!.getByRole('button', { name: 'Quit' })).toHaveCount(0)
    await expectApiWorks(page!)
    expect(logText(env.userData)).toContain('boot.cannot_open')

    // Quit is refused by main for this code.
    const quit = await page!.evaluate(() =>
      (
        window as unknown as { api: { recovery: { quit: () => Promise<{ ok: boolean }> } } }
      ).api.recovery.quit()
    )
    expect(quit.ok).toBe(false)

    // Reset: deleteDatabaseFiles uses rmSync without recursive, so a directory cannot be removed.
    await page!.getByRole('button', { name: 'Reset database and relaunch' }).click()
    await page!.getByRole('dialog').getByRole('button', { name: 'Reset and relaunch' }).click()
    await expect(page!.getByText('The database could not be reset')).toBeVisible()
    expect(statSync(dbPath).isDirectory()).toBe(true)
    expect(app.child.exitCode).toBeNull()
    await expect(page!.getByText('DB_OPEN_FAILED', { exact: true })).toBeVisible()
    expect(logText(env.userData)).toContain('reset.delete_failed')
  })

  test('migration_failed: conflicting table, no Quit, Reset recovers', async () => {
    const dbPath = join(env.userData, 'cognivo.db')
    seedSettings(env.userData, SETTINGS)
    sqlite(dbPath, 'CREATE TABLE sessions(x);')

    const app = await spawnApp(env)
    port = String(app.port)
    const page = await app.attach()
    expect(page).not.toBeNull()
    const text = await expectRecoveryUi(page!, 'DB_MIGRATION_FAILED')
    expect(text).not.toContain('Quit')
    await expectApiWorks(page!)
    const log = logText(env.userData)
    expect(log).toContain('boot.migration_failed')
    expect(text).not.toContain('boot.migration_failed')

    const ino = statSync(dbPath).ino
    await resetAndExpectNormal(app, page!, dbPath, ino)
    await expectSettingsKept(env.userData)
  })
})
