import { test, expect, type Page } from '@playwright/test'
import { basename } from 'node:path'
import {
  consentStatus,
  countRows,
  createEnv,
  importStatus,
  launchApp,
  readSettings,
  removeEnv,
  sourcesEnv,
  syncStartCount,
  type TestEnv
} from '../support'

const MODAL = 'Before Cognivo reads anything'
const nav = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).click()

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-consent-')
})
test.afterEach(() => {
  removeEnv(env)
})

async function firstRun(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog', { name: MODAL })
  await expect(dialog).toBeVisible()
  await page.getByRole('button', { name: 'Grant consent' }).click()
  await expect(page.getByRole('heading', { name: 'Where is your Claude history?' })).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => countRows(env)?.sessions ?? 0, { timeout: 20_000 }).toBeGreaterThan(0)
  await expect
    .poll(async () => (await importStatus(page)).state, { timeout: 20_000 })
    .not.toBe('running')
}

test('first run: Settings reachable, modal is non-dismissible, setup prefilled, exactly one sync', async () => {
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    const dialog = page.getByRole('dialog', { name: MODAL })

    // The launch pop-up is non-dismissible and shows step 1 of 2.
    await expect(dialog).toBeVisible()
    await expect(dialog.getByText('Step 1 of 2')).toBeVisible()
    await expect(dialog.getByRole('button', { name: /close/i })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    expect(syncStartCount(env)).toBe(0)

    // Not now closes it in place; Settings is reachable from the sidebar.
    await page.getByRole('button', { name: 'Not now' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await nav(page, 'Data & privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Data & privacy' })).toBeVisible()

    // Overview shows the inline blocked state, not the pop-up again.
    await nav(page, 'Overview')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Consent has not been granted yet.')).toBeVisible()
    await page.getByRole('button', { name: 'Grant consent' }).click()
    await expect(dialog).toBeVisible()

    // Grant -> setup step with the CLAUDE_CONFIG_DIR default prefilled.
    await dialog.getByRole('button', { name: 'Grant consent' }).click()
    await expect(page.getByRole('heading', { name: 'Where is your Claude history?' })).toBeVisible()
    const field = page.getByRole('textbox', { name: 'Claude folder' })
    await expect(field).toHaveValue(new RegExp(`${basename(env.base)}$`))
    expect(syncStartCount(env)).toBe(0)

    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect.poll(() => countRows(env)?.sessions ?? 0, { timeout: 20_000 }).toBeGreaterThan(0)
    await expect
      .poll(async () => (await importStatus(page)).state, { timeout: 20_000 })
      .toBe('done')
    expect(syncStartCount(env)).toBe(1)
  } finally {
    await app.close()
  }
  expect(syncStartCount(env)).toBe(1)
  expect(consentStatus(env.userData)).toBe('granted')
})

test('revoke hides data, deletes nothing, keeps Settings reachable and leaves no sync running', async () => {
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    await firstRun(page)
    const before = countRows(env)

    await nav(page, 'Data & privacy')
    await page.getByRole('button', { name: 'Revoke consent' }).click()
    const confirm = page.getByRole('dialog', { name: 'Revoke consent?' })
    await expect(confirm).toContainText('No data is deleted')
    await confirm.getByRole('button', { name: 'Revoke consent' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Revoked', { exact: true })).toBeVisible()

    // Nothing is syncing, and the stored rows are untouched.
    expect((await importStatus(page)).state).not.toBe('running')
    expect(consentStatus(env.userData)).toBe('revoked')
    expect(countRows(env)).toEqual(before)

    // Overview: modal again, no figures.
    await nav(page, 'Overview')
    await expect(page.getByRole('dialog', { name: MODAL })).toBeVisible()

    await expect(page.getByText('Spend per day')).toHaveCount(0)

    // Settings pages stay reachable (no modal). Not now closes the pop-up in place.
    await page.getByRole('button', { name: 'Not now' }).click()
    await nav(page, 'Data & privacy')
    await expect(page.getByRole('heading', { level: 1, name: 'Data & privacy' })).toBeVisible()
    await expect(page.getByText(/still stored on this device/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Delete it now' })).toBeVisible()
    await nav(page, 'Sources & sync')
    await expect(page.getByRole('heading', { level: 1, name: 'Sources & sync' })).toBeVisible()
    await nav(page, 'Diagnostics')
    await expect(page.getByRole('heading', { level: 1, name: 'Diagnostics' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(countRows(env)).toEqual(before)
  } finally {
    await app.close()
  }
  expect(consentStatus(env.userData)).toBe('revoked')
})

test('re-grant as a returning user skips setup, starts no sync and raises the Sync now prompt', async () => {
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    await firstRun(page)
    const before = countRows(env)
    const starts = syncStartCount(env)
    expect(starts).toBe(1)

    await nav(page, 'Data & privacy')
    await page.getByRole('button', { name: 'Revoke consent' }).click()
    await page
      .getByRole('dialog', { name: 'Revoke consent?' })
      .getByRole('button', { name: 'Revoke consent' })
      .click()
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Re-grant from the Overview modal.
    await nav(page, 'Overview')
    await page.getByRole('button', { name: 'Grant consent' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0) // no setup step
    await expect(page.getByRole('heading', { name: 'Where is your Claude history?' })).toHaveCount(
      0
    )
    expect(consentStatus(env.userData)).toBe('granted')
    expect((readSettings(env.userData)?.['sources'] as unknown[]).length).toBe(1)

    // Never starts a sync.
    expect((await importStatus(page)).state).not.toBe('running')
    expect(syncStartCount(env)).toBe(starts)
    expect(countRows(env)).toEqual(before)

    await nav(page, 'Sources & sync')
    await expect(page.getByText(/Sync now to read your history/)).toBeVisible()
    expect(syncStartCount(env)).toBe(starts)

    // Sync now applies it and clears the prompt.
    await page.locator('header').getByRole('button', { name: 'Sync now' }).click()
    await expect.poll(() => syncStartCount(env), { timeout: 20_000 }).toBe(starts + 1)
    await expect
      .poll(async () => (await importStatus(page)).state, { timeout: 20_000 })
      .toBe('done')
    await expect(page.getByText(/Sync now to read your history/)).toHaveCount(0)
    expect(countRows(env)).toEqual(before) // idempotent re-import
  } finally {
    await app.close()
  }
})
