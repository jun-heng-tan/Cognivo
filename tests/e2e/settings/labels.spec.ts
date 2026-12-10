import { test, expect, type Page } from '@playwright/test'
import {
  createEnv,
  grantConsentAndSetUp,
  launchApp,
  removeEnv,
  writeAgedSession,
  type TestEnv
} from '../support'

const cards = (page: Page) => page.getByRole('main').getByRole('article')
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })
const rail = (page: Page) =>
  page.getByRole('complementary', { name: 'Your labels for this session' })
const row = (page: Page, name: string) =>
  page.getByRole('row').filter({ has: page.getByText(name, { exact: true }) })

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-labels-', { fixtures: false })
  for (let i = 1; i <= 3; i++) writeAgedSession(env.project, `sess-0${i}`, i)
})
test.afterEach(() => {
  removeEnv(env)
})

async function openLabels(page: Page, tab: string): Promise<void> {
  await nav(page).getByRole('button', { name: 'Labels', exact: true }).click()
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
}

test('Labels: add, use, rename and delete a name, kept across a sync and a relaunch', async () => {
  test.setTimeout(120_000)
  let app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    // The folder's project is in use, so it cannot be deleted.
    await openLabels(page, 'Projects')
    await expect(row(page, 'project')).toContainText('In use. Move its sessions first.')
    await expect(page.getByRole('button', { name: 'Delete project', exact: true })).toBeDisabled()

    // Added names are unused and kept; an existing name is refused.
    await openLabels(page, 'Tags')
    const field = page.getByRole('textbox', { name: 'New tag' })
    await field.fill('release-q1')
    await field.press('Enter')
    await expect(page.getByText('Added tag “release-q1”')).toBeVisible()
    await expect(row(page, 'release-q1')).toContainText('Unused')
    await field.fill('RELEASE-Q1')
    await field.press('Enter')
    await expect(page.getByRole('alert')).toContainText('already exists')
    await field.fill('other')
    await field.press('Enter')
    await expect(row(page, 'other')).toBeVisible()

    // Use it on a session: it is offered there.
    await nav(page).getByRole('button', { name: 'Sessions' }).click()
    await page.getByRole('button', { name: /Sync now/ }).click()
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await cards(page).first().getByText('Main branch:').click()
    await rail(page).getByRole('combobox', { name: 'Tags' }).click()
    await page.getByRole('option', { name: /^release-q1/ }).click()
    await rail(page).getByRole('button', { name: 'Update' }).click()
    await expect(rail(page)).toContainText(/All changes saved at/)
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await expect(cards(page).first()).toContainText('#release-q1')

    // Filter by it, then rename: the card and the filter follow.
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page
      .getByRole('dialog', { name: 'Filters' })
      .getByRole('button', { name: 'release-q1' })
      .click()
    await expect(page.getByText(/Showing 1–1 of 1 session/)).toBeVisible()
    await page.keyboard.press('Escape')
    await openLabels(page, 'Tags')
    await page.getByRole('button', { name: 'Rename release-q1' }).click()
    const rename = page.getByRole('textbox', { name: 'New name for release-q1' })
    await rename.fill('Other')
    await rename.press('Enter')
    await expect(page.getByRole('alert')).toContainText('already exists')
    await rename.fill('release-q2')
    await rename.press('Enter')
    await expect(page.getByText('Applied to 1 session.')).toBeVisible()
    await nav(page).getByRole('button', { name: 'Sessions' }).click()
    await expect(page.getByRole('list', { name: 'Applied filters' })).toContainText('release-q2')
    await expect(cards(page)).toHaveCount(1)
    await expect(cards(page).first()).toContainText('#release-q2')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }

  // Kept after a relaunch (which syncs); deleting states the count.
  app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await openLabels(page, 'Tags')
    await expect(row(page, 'other')).toContainText('Unused')
    await page.getByRole('button', { name: 'Delete release-q2' }).click()
    const dialog = page.getByRole('dialog', { name: 'Delete tag “release-q2”?' })
    await expect(dialog).toContainText('removed from 1 session')
    await dialog.getByRole('button', { name: 'Delete tag' }).click()
    await expect(page.getByText('Removed from 1 session.')).toBeVisible()
    await expect(row(page, 'release-q2')).toHaveCount(0)
    await nav(page).getByRole('button', { name: 'Sessions' }).click()
    await expect(cards(page)).toHaveCount(3)
    await expect(cards(page).first()).not.toContainText('release-q2')
  } finally {
    await app.close()
  }
})
