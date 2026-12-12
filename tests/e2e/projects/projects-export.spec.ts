import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test'
import {
  createEnv,
  grantConsentAndSetUp,
  launchApp,
  removeEnv,
  writeAgedSession,
  type TestEnv
} from '../support'

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-project-export-', { fixtures: false })
  // Two sessions in "alpha", one in "beta", 3 to 5 days ago: inside 30 days in any zone.
  writeAgedSession(env.project, 'sess-a1', 3, { cwd: '/home/test/alpha' })
  writeAgedSession(env.project, 'sess-a2', 4, { cwd: '/home/test/alpha' })
  writeAgedSession(env.project, 'sess-b1', 5, { cwd: '/home/test/beta' })
})
test.afterEach(() => {
  removeEnv(env)
})

const main = (page: Page): Locator => page.getByRole('main')
const nav = (page: Page, name: string): Locator =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name })
const listRow = (page: Page, name: string): Locator =>
  main(page)
    .getByRole('table')
    .getByRole('row')
    .filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) })

/** Replaces the native save dialog in main: answers `path`, or cancels when it is null. */
async function stubSaveDialog(app: ElectronApplication, path: string | null): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    const answer = async (): Promise<{ canceled: boolean; filePath: string }> =>
      p === null ? { canceled: true, filePath: '' } : { canceled: false, filePath: p }
    dialog.showSaveDialog = answer as unknown as typeof dialog.showSaveDialog
  }, path)
}

/** Records (without the BOM), split on CRLF; the test data has no quoted line breaks. */
function readCsv(path: string): string[][] {
  const text = readFileSync(path, 'utf8')
  expect(text.startsWith('﻿')).toBe(true)
  expect(text.endsWith('\r\n')).toBe(true)
  return text
    .slice(1, -2)
    .split('\r\n')
    .map((l) => l.split(','))
}

test('Projects export: list with search, a project, and cancel', async () => {
  test.setTimeout(120_000)
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))

    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    await nav(page, 'Projects').click()
    await page.getByRole('radio', { name: '30 days' }).click()
    await expect(listRow(page, 'alpha')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('searchbox', { name: 'Search projects' }).fill('alp')
    await expect(listRow(page, 'beta')).toHaveCount(0)

    // The list: only the project that matches the search.
    const listPath = join(env.base, 'list.csv')
    await stubSaveDialog(app, listPath)
    await page.getByRole('button', { name: 'Export CSV' }).click()
    await expect(page.getByRole('status').getByText('Exported projects')).toBeVisible()
    const list = readCsv(listPath)
    expect(list[0]?.slice(0, 4)).toEqual(['project', 'project_kind', 'cost_usd', 'cost_status'])
    expect(list).toHaveLength(2)
    const head = list[0]!
    const alpha = Object.fromEntries(head.map((h, i) => [h, list[1]![i]]))
    expect(alpha.project).toBe('alpha')
    expect(alpha.sessions).toBe('2')
    expect(alpha.tokens_total).toMatch(/^\d+$/)
    expect(readFileSync(listPath, 'utf8')).not.toContain('SECRET_')

    // A project: one row per session.
    await listRow(page, 'alpha').getByRole('cell').nth(4).click()
    await expect(page.getByRole('tablist', { name: 'Project views' })).toBeVisible({
      timeout: 20_000
    })
    const detailPath = join(env.base, 'detail.csv')
    await stubSaveDialog(app, detailPath)
    await page.getByRole('button', { name: 'Export CSV' }).click()
    await expect(page.getByRole('status').getByText('Exported sessions of “alpha”')).toBeVisible()
    const detail = readCsv(detailPath)
    expect(detail[0]?.[0]).toBe('session_id')
    expect(
      detail
        .slice(1)
        .map((r) => r[0])
        .sort()
    ).toEqual(['sess-a1', 'sess-a2'])
    expect(readFileSync(detailPath, 'utf8')).not.toContain('SECRET_')

    // Cancel: nothing is written.
    const cancelled = join(env.base, 'cancelled.csv')
    await stubSaveDialog(app, null)
    await page.getByRole('button', { name: 'Export CSV' }).click()
    await expect(page.getByRole('status').getByText('Export cancelled')).toBeVisible()
    expect(existsSync(cancelled)).toBe(false)

    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
