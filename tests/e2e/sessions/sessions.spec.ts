import { test, expect, type Page } from '@playwright/test'
import {
  createEnv,
  grantConsentAndSetUp,
  launchApp,
  removeEnv,
  writeAgedSession,
  type TestEnv
} from '../support'

const DAY_MS = 86_400_000
const pad = (n: number): string => String(n).padStart(2, '0')

/**
 * Local 'YYYY-MM-DD' of the session written `daysAgo` days back. writeAgedSession keeps the
 * fixture's 10:00 UTC time on that UTC day, so the local day depends on the machine's zone.
 */
function localDay(daysAgo: number): string {
  const utcDay = new Date(Date.now() - daysAgo * DAY_MS).toISOString().slice(0, 10)
  const d = new Date(`${utcDay}T10:00:00.000Z`)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const cards = (page: Page) => page.getByRole('main').getByRole('article')

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-sessions-', { fixtures: false })
  // Ten sessions in "project", two in "other-proj", one per day from 1 to 12 days ago.
  for (let i = 1; i <= 12; i++) {
    writeAgedSession(env.project, `sess-${pad(i)}`, i, {
      cwd: i > 10 ? '/home/test/other-proj' : undefined
    })
  }
})
test.afterEach(() => {
  removeEnv(env)
})

test('Sessions list: paging, filters, sort, search, and state kept across pages', async () => {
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
    await page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name: 'Sessions' })
      .click()
    await expect(page.getByRole('heading', { level: 1, name: 'Sessions' })).toBeVisible()

    // 10 per page, newest first.
    await expect(page.getByText(/Showing 1–10 of 12 sessions/)).toBeVisible({ timeout: 20_000 })
    await expect(cards(page)).toHaveCount(10)
    await expect(cards(page).first()).toContainText('Invented session title')
    await expect(cards(page).first()).toContainText(/≈ \$[\d.]+estimated/)
    await expect(cards(page).first()).toContainText('Main branch: main')
    await expect(page.getByText('Page 1 of 2 · 10 per page')).toBeVisible()
    await expect(page.getByRole('button', { name: '← Newer' })).toBeDisabled()
    await page.getByRole('button', { name: 'Older →' }).click()
    await expect(page.getByText('Page 2 of 2 · 10 per page')).toBeVisible()
    await expect(cards(page)).toHaveCount(2)
    await expect(cards(page).first()).toContainText('other-proj')
    await page.getByRole('button', { name: '← Newer' }).click()
    await expect(page.getByText('Page 1 of 2 · 10 per page')).toBeVisible()

    // Project filter, from the panel; removed again from its chip.
    const filterButton = page.getByRole('button', { name: /^Filter/ })
    await filterButton.click()
    const panel = page.getByRole('dialog', { name: 'Filters' })
    await panel.getByRole('button', { name: 'other-proj' }).click()
    await expect(page.getByText(/Showing 1–2 of 2 sessions/)).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Show 2 results' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)
    await expect(filterButton).toBeFocused()
    const applied = page.getByRole('list', { name: 'Applied filters' })
    await applied.getByRole('button', { name: 'Remove project other-proj' }).click()
    await expect(page.getByText(/Showing 1–10 of 12 sessions/)).toBeVisible()

    // Typed start-date range: the sessions from 1 to 3 days ago.
    await filterButton.click()
    await panel.getByLabel('From').fill(localDay(3))
    await panel.getByLabel('To').fill(localDay(1))
    await expect(page.getByText(/Showing 1–3 of 3 sessions/)).toBeVisible()
    await panel.getByRole('button', { name: 'Clear all' }).click()
    await expect(page.getByText(/Showing 1–10 of 12 sessions/)).toBeVisible()

    // Sort and search.
    await panel.getByRole('radio', { name: 'Estimated cost' }).click()
    await expect(applied).toContainText('Estimated cost')
    await panel.getByRole('button', { name: /^Show \d+ results$/ }).click()
    await page.getByRole('searchbox', { name: 'Search sessions' }).fill('other')
    await expect(page.getByText(/Showing 1–2 of 2 sessions/)).toBeVisible()

    // Leaving and coming back keeps search, sort and filters.
    const nav = page.getByRole('navigation', { name: 'Main' })
    await nav.getByRole('button', { name: 'Overview' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
    await nav.getByRole('button', { name: 'Sessions' }).click()
    await expect(page.getByRole('searchbox', { name: 'Search sessions' })).toHaveValue('other')
    await expect(applied).toContainText('Estimated cost')
    await expect(page.getByText(/Showing 1–2 of 2 sessions/)).toBeVisible()

    // Sync now works from this page too.
    await page.getByRole('button', { name: /Sync now/ }).click()
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText(/Showing 1–2 of 2 sessions/)).toBeVisible()

    const text = await page.locator('body').innerText()
    expect(text).not.toContain('SECRET_')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
