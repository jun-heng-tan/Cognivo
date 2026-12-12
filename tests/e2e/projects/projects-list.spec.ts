import { test, expect, type Locator, type Page } from '@playwright/test'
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
  env = createEnv('cognivo-e2e-projects-', { fixtures: false })
  // Two sessions in "alpha", one in "beta", all 3 or more days ago, so Today is empty in any zone.
  writeAgedSession(env.project, 'sess-a1', 3, { cwd: '/home/test/alpha' })
  writeAgedSession(env.project, 'sess-a2', 4, { cwd: '/home/test/alpha' })
  writeAgedSession(env.project, 'sess-b1', 5, { cwd: '/home/test/beta' })
})
test.afterEach(() => {
  removeEnv(env)
})

const nav = (page: Page, name: string): Locator =>
  page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name })

/** The dollar figure in a cost cell (the certainty mark and its tooltip follow it). */
async function dollars(cell: Locator): Promise<string> {
  const m = (await cell.innerText()).match(/\$[\d,.]+/)
  expect(m, 'a dollar figure').not.toBeNull()
  return m![0]
}

const projectRow = (page: Page, name: string): Locator =>
  page
    .getByRole('main')
    .getByRole('table')
    .getByRole('row')
    .filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) })

test('Projects list: rows, cost equals the Overview, empty range, search, open and back', async () => {
  test.setTimeout(60_000)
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

    // Overview, All history: the Spend by project figures.
    await page.getByRole('radio', { name: 'All history' }).click()
    const spend = page.getByRole('region', { name: 'Spend by project' })
    await expect(spend.getByRole('row')).toHaveCount(3, { timeout: 20_000 })
    const overviewCost = async (name: string): Promise<string> =>
      dollars(
        spend
          .getByRole('row')
          .filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) })
          .getByRole('cell')
          .nth(1)
      )
    const alphaOverview = await overviewCost('alpha')
    const betaOverview = await overviewCost('beta')

    // Projects keeps the shared range.
    await nav(page, 'Projects').click()
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible()
    await expect(page.getByRole('radio', { name: 'All history' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    const rows = page.getByRole('main').getByRole('table').getByRole('row')
    await expect(rows).toHaveCount(3, { timeout: 20_000 })
    // Cost, highest first: alpha has two sessions.
    await expect(rows.nth(1)).toContainText('alpha')
    await expect(rows.nth(2)).toContainText('beta')
    await expect(projectRow(page, 'alpha').getByRole('cell').nth(4)).toHaveText('2')
    await expect(projectRow(page, 'beta').getByRole('cell').nth(4)).toHaveText('1')
    expect(await dollars(projectRow(page, 'alpha').getByRole('cell').nth(1))).toBe(alphaOverview)
    expect(await dollars(projectRow(page, 'beta').getByRole('cell').nth(1))).toBe(betaOverview)
    // All history has no earlier period to compare with.
    await expect(projectRow(page, 'alpha').getByRole('cell').nth(2)).toContainText('—')

    // Today has no usage: the page says so and offers to widen.
    await page.getByRole('radio', { name: 'Today' }).click()
    await expect(page.getByText('No usage in this period.')).toBeVisible({ timeout: 20_000 })
    await expect(projectRow(page, 'alpha').getByRole('cell').nth(1)).toHaveText(
      '—No usage in this period'
    )
    await page.getByRole('button', { name: 'Widen to All history' }).click()
    await expect(page.getByRole('radio', { name: 'All history' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(page.getByText('No usage in this period.')).toHaveCount(0)

    // Search by name, ignoring case.
    const search = page.getByRole('searchbox', { name: 'Search projects' })
    await search.fill('BET')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(1)).toContainText('beta')
    await search.fill('')
    await expect(rows).toHaveCount(3)

    // Sort by Tokens, search, open a project, then Back keeps both.
    await page.getByRole('button', { name: /^Tokens/ }).click()
    await search.fill('a')
    await projectRow(page, 'alpha').getByRole('cell').nth(4).click()
    await expect(page.getByRole('heading', { level: 1, name: 'alpha' })).toBeVisible()
    await page.getByRole('button', { name: '← Back to Projects' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeFocused()
    await expect(search).toHaveValue('a')
    await expect(page.getByRole('columnheader', { name: /^Tokens/ })).toHaveAttribute(
      'aria-sort',
      'ascending'
    )

    // Keyboard: Enter on a focused row opens it.
    await projectRow(page, 'beta').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: 'beta' })).toBeVisible()

    const text = await page.locator('body').innerText()
    expect(text).not.toContain('SECRET_')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
