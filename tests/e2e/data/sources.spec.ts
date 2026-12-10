import { test, expect, type Page } from '@playwright/test'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  countRows,
  createEnv,
  importStatus,
  launchApp,
  readSettings,
  removeEnv,
  seedSettings,
  sessionIds,
  sourcesEnv,
  syncStartCount,
  writeAgedSession,
  type TestEnv
} from '../support'

let env: TestEnv
let extra: string[] = []
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-sources-')
  extra = []
})
test.afterEach(() => {
  removeEnv(env)
  for (const d of extra) rmSync(d, { recursive: true, force: true })
})

/** A second, throwaway Claude folder (with a projects subfolder). */
function secondRoot(): { base: string; project: string } {
  const base = mkdtempSync(join(tmpdir(), 'cognivo-e2e-src2-'))
  extra.push(base)
  const project = join(base, 'projects', '-home-test-other')
  mkdirSync(project, { recursive: true })
  return { base, project }
}

const dbPath = (): string => join(env.userData, 'cognivo.db')
const settingsSources = (): Array<{ path: string }> =>
  readSettings(env.userData)?.['sources'] as Array<{ path: string }>

/** Starts with granted consent, one saved source (env.base) and a finished startup sync. */
async function startSynced(): Promise<{
  page: Page
  close: () => Promise<void>
}> {
  seedSettings(env.userData, { sources: [{ id: 'src-1', path: env.base, lastSyncedAt: null }] })
  const app = await launchApp(env, sourcesEnv(env))
  const page = await app.firstWindow()
  await expect.poll(() => countRows(env)?.sessions ?? 0, { timeout: 20_000 }).toBeGreaterThan(0)
  await expect.poll(async () => (await importStatus(page)).state, { timeout: 20_000 }).toBe('done')
  await page.getByRole('button', { name: 'Sources & sync', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Sources & sync' })).toBeVisible()
  return { page, close: () => app.close() }
}

async function typePath(page: Page, path: string): Promise<void> {
  await page.getByRole('textbox', { name: 'Claude folder' }).fill(path)
}

async function openAdd(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Add source', exact: true }).click()
}

test('adds a typed source; duplicate and nested are rejected; a missing folder is allowed with a warning; nothing syncs', async () => {
  const second = secondRoot()
  writeAgedSession(second.project, 'sess-0003', 1)
  const { page, close } = await startSynced()
  try {
    const before = countRows(env)
    const starts = syncStartCount(env)
    await openAdd(page)
    const form = page.getByRole('dialog', { name: 'Add source' })
    const add = form.getByRole('button', { name: 'Add', exact: true })

    // Nothing is checked while typing: Add is enabled and no message appears.
    await typePath(page, env.base)
    await expect(add).toBeEnabled()
    await expect(form.getByRole('alert')).toHaveCount(0)
    await add.click()
    await expect(form.getByRole('alert')).toContainText(
      'This folder is already one of your sources.'
    )

    await typePath(page, join(env.base, 'projects', '-home-test-project'))
    await add.click()
    await expect(form.getByRole('alert')).toContainText(/already one of your sources|overlaps/)

    // A folder that contains an existing source is nested too.
    await typePath(page, tmpdir())
    await add.click()
    await expect(form.getByRole('alert')).toContainText(
      'This folder overlaps a source you already have: one is inside the other.'
    )
    expect(settingsSources()).toHaveLength(1)

    // Missing folder: allowed, shown as Not found in the list.
    const missing = join(tmpdir(), `cognivo-e2e-missing-${Date.now()}`)
    await typePath(page, missing)
    await add.click()
    await expect(page.getByText('Not found', { exact: true })).toBeVisible()

    // A real second source.
    await openAdd(page)
    await typePath(page, second.base)
    await add.click()
    await expect(page.getByRole('table', { name: 'Claude sources' }).getByRole('row')).toHaveCount(
      4
    )
    await expect(page.getByText(/Sync now to read your history/)).toBeVisible()

    expect(settingsSources().map((s) => s.path)).toHaveLength(3)
    // Add never starts a sync: the db and the sync count are unchanged.
    expect((await importStatus(page)).state).not.toBe('running')
    expect(syncStartCount(env)).toBe(starts)
    expect(countRows(env)).toEqual(before)
    expect(sessionIds(dbPath())).not.toContain('sess-0003')

    // Sync now applies it.
    await page.locator('header').getByRole('button', { name: 'Sync now' }).click()
    await expect.poll(() => sessionIds(dbPath()), { timeout: 20_000 }).toContain('sess-0003')
    await expect(page.getByText(/Sync now to read your history/)).toHaveCount(0)
  } finally {
    await close()
  }
})

test('removing a source keeps its imported data and starts no sync', async () => {
  const second = secondRoot()
  writeAgedSession(second.project, 'sess-0003', 1)
  const { page, close } = await startSynced()
  try {
    await openAdd(page)
    await typePath(page, second.base)
    await page
      .getByRole('dialog', { name: 'Add source' })
      .getByRole('button', { name: 'Add', exact: true })
      .click()
    await expect(page.getByRole('table', { name: 'Claude sources' }).getByRole('row')).toHaveCount(
      3
    )
    await page.locator('header').getByRole('button', { name: 'Sync now' }).click()
    await expect.poll(() => sessionIds(dbPath()), { timeout: 20_000 }).toContain('sess-0003')
    await expect
      .poll(async () => (await importStatus(page)).state, { timeout: 20_000 })
      .toBe('done')
    const before = countRows(env)
    const starts = syncStartCount(env)

    await page
      .getByRole('button', { name: new RegExp(`^Remove .*${second.base.slice(-8)}`) })
      .click()
    const dialog = page.getByRole('dialog', { name: 'Remove this source?' })
    await expect(dialog).toContainText(
      'Removing this source does not delete its stored data. Sessions already imported stay in Cognivo until you delete them or retention removes them.'
    )
    await dialog.getByRole('button', { name: 'Remove source' }).click()
    await expect(page.getByRole('table', { name: 'Claude sources' }).getByRole('row')).toHaveCount(
      2
    )
    await expect(page.getByText(/Sync now to read your history/)).toBeVisible()

    expect(settingsSources()).toHaveLength(1)
    expect((await importStatus(page)).state).not.toBe('running')
    expect(syncStartCount(env)).toBe(starts)
    expect(countRows(env)).toEqual(before)
    expect(sessionIds(dbPath())).toContain('sess-0003')
  } finally {
    await close()
  }
})

test('a session present under two sources is stored once', async () => {
  const second = secondRoot()
  // The very same session (same id, same content) also lives in the second source.
  cpSync(join(env.project, 'sess-0001.jsonl'), join(second.project, 'sess-0001.jsonl'))
  cpSync(join(env.project, 'sess-0001'), join(second.project, 'sess-0001'), { recursive: true })
  const { page, close } = await startSynced()
  try {
    const before = countRows(env)
    await openAdd(page)
    await typePath(page, second.base)
    await page
      .getByRole('dialog', { name: 'Add source' })
      .getByRole('button', { name: 'Add', exact: true })
      .click()
    await expect(page.getByRole('table', { name: 'Claude sources' }).getByRole('row')).toHaveCount(
      3
    )
    await page.locator('header').getByRole('button', { name: 'Sync now' }).click()
    await expect
      .poll(async () => (await importStatus(page)).state, { timeout: 20_000 })
      .toBe('done')
    await expect(page.getByText(/Sync now to read your history/)).toHaveCount(0)
    expect(sessionIds(dbPath())).toEqual(['sess-0001'])
    expect(countRows(env)).toEqual(before)
  } finally {
    await close()
  }
})
