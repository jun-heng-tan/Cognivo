import { test, expect, type Page } from '@playwright/test'
import {
  createEnv,
  grantConsentAndSetUp,
  launchApp,
  removeEnv,
  writeAgedSession,
  type TestEnv
} from '../support'

const pad = (n: number): string => String(n).padStart(2, '0')
const cards = (page: Page) => page.getByRole('main').getByRole('article')
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })
const bulk = (page: Page) => page.getByRole('dialog', { name: /^Edit labels for/ })
const tick = (page: Page, i: number) => cards(page).nth(i).getByRole('checkbox')

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-bulk-', { fixtures: false })
  for (let i = 1; i <= 12; i++) writeAgedSession(env.project, `sess-${pad(i)}`, i)
})
test.afterEach(() => {
  removeEnv(env)
})

async function openSessions(page: Page): Promise<void> {
  await nav(page).getByRole('button', { name: 'Sessions' }).click()
  await expect(page.getByText(/Showing 1–10 of 12 sessions/)).toBeVisible({ timeout: 20_000 })
}

async function start(page: Page): Promise<void> {
  await grantConsentAndSetUp(page, env)
  await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
  await openSessions(page)
}

test('Bulk edit: staged changes apply together on Update and survive a sync and a relaunch', async () => {
  test.setTimeout(120_000)
  let app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await start(page)

    for (const i of [0, 1, 2]) await tick(page, i).check()
    await expect(page.getByText('3 selected')).toBeVisible()
    await page.getByRole('button', { name: 'Edit labels…' }).click()
    const d = bulk(page)
    await d.getByRole('combobox', { name: 'Add tags' }).fill('urgent,')
    await d.getByRole('tab', { name: /^Tasks/ }).click()
    await d.getByRole('combobox', { name: 'Set task to' }).fill('JIRA-7')
    await page.keyboard.press('Enter')
    await d.getByRole('tab', { name: /^Projects/ }).click()
    await d.getByRole('combobox', { name: 'Set project to' }).fill('client-x')
    await page.keyboard.press('Enter')
    await expect(d).toContainText('3 fields edited. Not saved yet.')

    // Nothing changes until the confirmation is accepted.
    await d.getByRole('button', { name: 'Update' }).click()
    const confirm = page.getByRole('dialog', { name: 'Update 3 sessions?' })
    await expect(confirm).toContainText('Set project to “client-x”')
    await confirm.getByRole('button', { name: 'Back' }).click()
    await expect(cards(page).first()).not.toContainText('client-x')
    await d.getByRole('button', { name: 'Update' }).click()
    await confirm.getByRole('button', { name: 'Update 3 sessions' }).click()
    await expect(page.getByText('Updated 3 sessions')).toBeVisible()
    for (const i of [0, 1, 2]) {
      await expect(cards(page).nth(i)).toContainText('#urgent')
      await expect(cards(page).nth(i)).toContainText('JIRA-7')
      await expect(cards(page).nth(i)).toContainText('client-x')
    }
    await expect(cards(page).nth(3)).not.toContainText('client-x')
    await expect(page.getByText('3 selected')).toHaveCount(0)

    // Remove the tag from one; the others keep it, and a sync changes nothing.
    await tick(page, 0).check()
    await page.getByRole('button', { name: 'Edit labels…' }).click()
    await d.getByRole('combobox', { name: 'Remove tags' }).click()
    await page.getByRole('option', { name: /^urgent/ }).click()
    await d.getByRole('button', { name: 'Update' }).click()
    await page.getByRole('button', { name: 'Update 1 session' }).click()
    await expect(cards(page).nth(0)).not.toContainText('#urgent')
    await page.getByRole('button', { name: /Sync now/ }).click()
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await expect(cards(page).nth(1)).toContainText('#urgent')
    await expect(cards(page).nth(0)).toContainText('client-x')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }

  app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await openSessions(page)
    await expect(cards(page).nth(0)).toContainText('JIRA-7')
    await expect(cards(page).nth(0)).not.toContainText('#urgent')
    await expect(cards(page).nth(2)).toContainText('#urgent')
  } finally {
    await app.close()
  }
})

test('Bulk edit: the selection rules, the leave guard, and the keyboard alone', async () => {
  test.setTimeout(120_000)
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await start(page)

    // Ticking does not open the card; the filters stay; opening a session and Back keeps the tick.
    await tick(page, 0).check()
    await expect(page.getByRole('searchbox', { name: 'Search sessions' })).toBeVisible()
    await cards(page).nth(1).getByText('Main branch:').click()
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await expect(tick(page, 0)).toBeChecked()

    // A page change, a filter and leaving Sessions clear it.
    await page.getByRole('button', { name: 'Older →' }).click()
    await page.getByRole('button', { name: '← Newer' }).click()
    await expect(page.getByText('Page 1 of 2 · 10 per page')).toBeVisible()
    await expect(tick(page, 0)).not.toBeChecked()
    await tick(page, 0).check()
    await page.getByRole('button', { name: /^Filter/ }).click()
    await page
      .getByRole('dialog', { name: 'Filters' })
      .getByRole('button', { name: 'Not rated' })
      .click()
    await page.keyboard.press('Escape')
    await expect(tick(page, 0)).not.toBeChecked()
    await tick(page, 0).check()
    await nav(page).getByRole('button', { name: 'Overview' }).click()
    await nav(page).getByRole('button', { name: 'Sessions' }).click()
    await expect(tick(page, 0)).not.toBeChecked()

    // Staged changes: Escape and closing the window ask first.
    await page.getByRole('checkbox', { name: 'Select all on this page' }).check()
    await expect(page.getByText('10 selected')).toBeVisible()
    await page.getByRole('button', { name: 'Edit labels…' }).click()
    const d = bulk(page)
    await d.getByRole('combobox', { name: 'Add tags' }).fill('kept-out,')
    const leave = page.getByRole('dialog', { name: 'Leave without updating?' })
    await d.getByRole('tab', { name: /^Tags/ }).focus()
    await page.keyboard.press('Escape')
    await leave.getByRole('button', { name: 'Keep editing' }).click()
    await expect(d).toContainText('1 field edited')
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    await expect(leave).toBeVisible()
    await leave.getByRole('button', { name: 'Keep editing' }).click()
    await d.getByRole('button', { name: 'Cancel' }).click()
    await leave.getByRole('button', { name: 'Discard and leave' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(cards(page).first()).not.toContainText('#kept-out')
    await page.getByRole('button', { name: 'Clear selection' }).click()

    // Keyboard alone: Space ticks, Enter opens, type, and Enter through the confirmation.
    await tick(page, 0).focus()
    await page.keyboard.press('Space')
    await page.getByRole('button', { name: 'Edit labels…' }).focus()
    await page.keyboard.press('Enter')
    await expect(d.getByRole('tab', { name: /^Tags/ })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(d.getByRole('combobox', { name: 'Add tags' })).toBeFocused()
    await page.keyboard.type('by-key')
    await page.keyboard.press('Enter')
    await d.getByRole('button', { name: 'Update' }).focus()
    await page.keyboard.press('Enter')
    const confirm = page.getByRole('dialog', { name: 'Update 1 session?' })
    await confirm.getByRole('button', { name: 'Update 1 session' }).focus()
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(
        true
      )
    }
    await confirm.getByRole('button', { name: 'Update 1 session' }).focus()
    await page.keyboard.press('Enter')
    await expect(cards(page).first()).toContainText('#by-key')
    await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible()
    // Focus is not lost to the page when the dialogs close.
    expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true)
  } finally {
    await app.close()
  }
})
