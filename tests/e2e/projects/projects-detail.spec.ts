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
  env = createEnv('cognivo-e2e-project-detail-', { fixtures: false })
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
const rail = (page: Page): Locator =>
  page.getByRole('complementary', { name: 'Your labels for this session' })
const listRow = (page: Page, name: string): Locator =>
  main(page)
    .getByRole('table')
    .getByRole('row')
    .filter({ has: page.locator('b', { hasText: new RegExp(`^${name}$`) }) })
const panel = (page: Page, name: string): Locator =>
  main(page).getByRole('region', { name, exact: true })

test('Project detail: tabs, a task opens Sessions filtered, Back keeps sort and search', async () => {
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

    // Give the newest alpha session a task in Sessions.
    await nav(page, 'Sessions').click()
    const cards = main(page).getByRole('article')
    await expect(cards).toHaveCount(3, { timeout: 20_000 })
    await cards.first().getByRole('button', { name: 'Invented session title' }).click()
    const task = rail(page).getByRole('combobox', { name: 'Task', exact: true })
    await task.fill('JIRA-1')
    await task.press('Enter')
    await rail(page).getByRole('button', { name: 'Update' }).click()
    await expect(rail(page)).toContainText(/All changes saved at/)

    // Projects, 30 days: sort by Tokens and search, then open alpha.
    await nav(page, 'Projects').click()
    await page.getByRole('radio', { name: '30 days' }).click()
    await expect(listRow(page, 'alpha')).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: /^Tokens/ }).click()
    const search = page.getByRole('searchbox', { name: 'Search projects' })
    await search.fill('a')
    await listRow(page, 'alpha').getByRole('cell').nth(4).click()
    await expect(page.getByRole('heading', { level: 1, name: 'alpha' })).toBeFocused()

    // KPI strip and every tab.
    const tabs = page.getByRole('tablist', { name: 'Project views' })
    await expect(tabs).toBeVisible({ timeout: 20_000 })
    await expect(main(page).getByText('Cache hit rate', { exact: true })).toBeVisible()
    await expect(panel(page, 'Cost per day')).toBeVisible()
    await expect(panel(page, 'Cost by model')).toBeVisible()
    await page.getByRole('tab', { name: /^Sessions/ }).click()
    await expect(panel(page, 'Most expensive sessions').getByRole('row')).toHaveCount(3)
    await page.getByRole('tab', { name: 'Skills & subagents' }).click()
    await expect(panel(page, 'Subagents')).toBeVisible()
    await page.getByRole('tab', { name: 'Breakdowns' }).click()
    const byTask = panel(page, 'By task').getByRole('table')
    await expect(byTask.getByRole('row')).toHaveCount(3)
    const none = byTask.getByRole('row').filter({ hasText: /^None/ })
    await expect(none).not.toHaveAttribute('data-openable', /.*/)
    const jira = byTask.getByRole('row').filter({ hasText: 'JIRA-1' })
    await expect(jira).toHaveAttribute('data-openable', 'true')

    // A task opens Sessions filtered to the project, the task and the period.
    await jira.getByRole('cell').nth(1).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible()
    const applied = page.getByRole('list', { name: 'Applied filters' })
    await expect(applied.getByRole('button', { name: 'Remove project alpha' })).toBeVisible()
    await expect(applied.getByRole('button', { name: 'Remove task JIRA-1' })).toBeVisible()
    await expect(applied.getByRole('button', { name: /^Remove date/ })).toBeVisible()
    await expect(cards).toHaveCount(1, { timeout: 20_000 })

    // Back on Projects: sort and search are kept.
    await nav(page, 'Projects').click()
    await expect(search).toHaveValue('a')
    await expect(page.getByRole('columnheader', { name: /^Tokens/ })).toHaveAttribute(
      'aria-sort',
      'ascending'
    )

    // Open alpha again; Back keeps them too and focuses the list heading.
    await listRow(page, 'alpha').getByRole('cell').nth(4).click()
    await expect(tabs).toBeVisible({ timeout: 20_000 })
    await page.getByRole('button', { name: '← Back to Projects' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeFocused()
    await expect(search).toHaveValue('a')
    await expect(page.getByRole('columnheader', { name: /^Tokens/ })).toHaveAttribute(
      'aria-sort',
      'ascending'
    )

    // A session row opens that session.
    await listRow(page, 'alpha').getByRole('cell').nth(4).click()
    await page.getByRole('tab', { name: /^Sessions/ }).click()
    await panel(page, 'Most expensive sessions').getByRole('row').nth(1).click()
    await expect(
      page.getByRole('heading', { level: 1, name: 'Invented session title' })
    ).toBeFocused()

    const text = await page.locator('body').innerText()
    expect(text).not.toContain('SECRET_')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
