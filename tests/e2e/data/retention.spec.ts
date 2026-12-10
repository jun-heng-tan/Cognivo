import { test, expect, type Page } from '@playwright/test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  countRows,
  createEnv,
  importStatus,
  launchApp,
  removeEnv,
  seedSettings,
  sessionIds,
  sourcesEnv,
  TABLES,
  writeAgedSession,
  type TestEnv
} from '../support'

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-retention-', { fixtures: false })
})
test.afterEach(() => {
  removeEnv(env)
})

const dbPath = (): string => join(env.userData, 'cognivo.db')
const ids = (): string[] => sessionIds(dbPath()) ?? []

/** Five sessions of identical size, last activity 1, 10, 60, 100 and 200 days ago. */
function seedSessions(): { files: Record<string, string> } {
  const files: Record<string, string> = {}
  for (const [id, days] of [
    ['sess-recent-1', 1],
    ['sess-recent-2', 10],
    ['sess-old-1', 60],
    ['sess-old-2', 100],
    ['sess-gone', 200]
  ] as const) {
    files[id] = writeAgedSession(env.project, id, days)
  }
  return { files }
}

async function syncedPage(page: Page): Promise<void> {
  await expect(async () => expect(ids()).toHaveLength(5)).toPass({ timeout: 20_000 })
  await expect.poll(async () => (await importStatus(page)).state, { timeout: 20_000 }).toBe('done')
}

test('shortening retention deletes expired sessions after typed DELETE; lengthening brings back only what is still on disk', async () => {
  const { files } = seedSessions()
  seedSettings(env.userData, {
    retention: { days: null },
    sources: [{ id: 'src-1', path: env.base, lastSyncedAt: null }]
  })
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    await syncedPage(page) // imported with Forever
    const full = countRows(env)!
    expect(ids()).toEqual(
      ['sess-gone', 'sess-old-1', 'sess-old-2', 'sess-recent-1', 'sess-recent-2'].sort()
    )

    await page.getByRole('button', { name: 'Data & privacy', exact: true }).click()
    await page.getByRole('radio', { name: '30 days' }).click()
    await page.getByRole('button', { name: 'Save retention' }).click()

    // Dialog: states the count, requires the exact word DELETE.
    const dialog = page.getByRole('dialog', { name: 'Delete 3 sessions?' })
    await expect(dialog).toContainText('3 sessions')
    const confirm = dialog.getByRole('button', { name: 'Delete 3 sessions' })
    await expect(confirm).toBeDisabled()
    const typed = dialog.getByRole('textbox')
    await typed.fill('delete')
    await expect(confirm).toBeDisabled()
    await typed.fill('DELET')
    await expect(confirm).toBeDisabled()
    await typed.fill('DELETE')
    await expect(confirm).toBeEnabled()
    await confirm.click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Expired sessions are gone; recent ones are kept in full (2 of 5 identical sessions' rows).
    await expect(async () => expect(ids()).toEqual(['sess-recent-1', 'sess-recent-2'])).toPass({
      timeout: 10_000
    })
    const kept = countRows(env)!
    for (const t of TABLES) expect(kept[t] * 5, t).toBe(full[t] * 2)

    // Claude removes one expired file before the period is lengthened (D4).
    rmSync(files['sess-gone'])

    // Lengthen to Forever: nothing deleted now, then a prompt on Sources & sync.
    await page.getByRole('radio', { name: 'Forever' }).click()
    await page.getByRole('button', { name: 'Save retention' }).click()
    const longer = page.getByRole('dialog', { name: 'Keep data forever?' })
    await expect(longer).toContainText('Nothing is deleted now.')
    await longer.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(ids()).toEqual(['sess-recent-1', 'sess-recent-2'])
    expect(countRows(env)).toEqual(kept)
    expect((await importStatus(page)).state).not.toBe('running')

    await page.getByRole('button', { name: 'Sources & sync', exact: true }).click()
    await expect(page.getByText(/Sync now to read your history/)).toBeVisible()
    await page.locator('header').getByRole('button', { name: 'Sync now' }).click()

    // Sessions whose files still exist return; the removed one does not.
    await expect(async () =>
      expect(ids()).toEqual(['sess-old-1', 'sess-old-2', 'sess-recent-1', 'sess-recent-2'])
    ).toPass({ timeout: 20_000 })
    await expect
      .poll(async () => (await importStatus(page)).state, { timeout: 20_000 })
      .toBe('done')
    await expect(page.getByText(/Sync now to read your history/)).toHaveCount(0)
    expect(ids()).not.toContain('sess-gone')
    const back = countRows(env)!
    for (const t of TABLES) expect(back[t] * 5, t).toBe(full[t] * 4)
  } finally {
    await app.close()
  }
})

test('retention applies to a fresh import: sessions older than the period are never imported', async () => {
  seedSessions()
  seedSettings(env.userData, {
    retention: { days: 30 },
    sources: [{ id: 'src-1', path: env.base, lastSyncedAt: null }]
  })
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    await expect(async () => expect(ids()).toEqual(['sess-recent-1', 'sess-recent-2'])).toPass({
      timeout: 20_000
    })
    await expect
      .poll(async () => (await importStatus(page)).state, { timeout: 20_000 })
      .toBe('done')
    expect(ids()).toEqual(['sess-recent-1', 'sess-recent-2'])
  } finally {
    await app.close()
  }
})
