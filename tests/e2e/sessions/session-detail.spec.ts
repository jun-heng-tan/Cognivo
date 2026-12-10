import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { test, expect, type ElectronApplication, type Page } from '@playwright/test'
import { join } from 'node:path'
import {
  createEnv,
  grantConsentAndSetUp,
  labelledSessions,
  launchApp,
  removeEnv,
  root,
  writeAgedSession,
  type TestEnv
} from '../support'

const pad = (n: number): string => String(n).padStart(2, '0')
const cards = (page: Page) => page.getByRole('main').getByRole('article')
const rail = (page: Page) =>
  page.getByRole('complementary', { name: 'Your labels for this session' })
const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-detail-', { fixtures: false })
  for (let i = 1; i <= 12; i++) writeAgedSession(env.project, `sess-${pad(i)}`, i)
})
test.afterEach(() => {
  removeEnv(env)
})

function watchErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

async function openSessions(page: Page): Promise<void> {
  await nav(page).getByRole('button', { name: 'Sessions' }).click()
  await expect(page.getByText(/Showing 1–10 of 12 sessions/)).toBeVisible({ timeout: 20_000 })
}

test('Session detail: labels are saved with one Update, survive a sync and a relaunch, and leaving with edits asks first', async () => {
  test.setTimeout(120_000)
  let app: ElectronApplication = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors = watchErrors(page)
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await openSessions(page)

    // Page 2 first, so Back can show that the page is kept.
    await page.getByRole('button', { name: 'Older →' }).click()
    await expect(page.getByText('Page 2 of 2 · 10 per page')).toBeVisible()
    await page.getByRole('button', { name: '← Newer' }).click()

    // Open the newest session.
    await cards(page).first().getByRole('button', { name: 'Invented session title' }).click()
    await expect(
      page.getByRole('heading', { level: 1, name: 'Invented session title' })
    ).toBeFocused()
    const overview = page.getByRole('tabpanel', { name: 'Overview' })
    await expect(overview.getByText('Estimated cost', { exact: true })).toBeVisible()
    await expect(
      overview.getByRole('table', { name: 'Tokens and estimated cost by model' })
    ).toBeVisible()
    await expect(overview.getByRole('region', { name: 'Session details' })).toContainText('sess-01')
    await page.getByRole('tab', { name: 'Turns' }).click()
    await expect(page.getByRole('tabpanel', { name: 'Turns' })).toContainText('held in memory only')
    await page.getByRole('tab', { name: 'Overview' }).click()

    // Defaults: the folder's project, nothing else, nothing to update.
    const r = rail(page)
    await expect(r.getByRole('combobox', { name: 'Project' })).toHaveValue('project')
    await expect(r.getByRole('button', { name: 'Update' })).toBeDisabled()

    // Edit every field.
    await r.getByRole('textbox', { name: 'Title' }).fill('E2E title')
    await expect(page.getByRole('heading', { level: 1, name: 'E2E title' })).toBeVisible()
    const project = r.getByRole('combobox', { name: 'Project' })
    await project.fill('client-x')
    await project.press('Enter')
    await expect(r.getByText('New', { exact: true })).toBeVisible()
    await r.getByRole('combobox', { name: 'Task types' }).fill('Bug fix')
    await r.getByRole('combobox', { name: 'Task types' }).press('Enter')
    await r.getByRole('combobox', { name: 'Task', exact: true }).fill('JIRA-1')
    await r.getByRole('combobox', { name: 'Task', exact: true }).press('Enter')
    await r.getByRole('combobox', { name: 'Tags' }).fill('urgent,')
    await r.getByRole('button', { name: '4 of 5' }).click()
    await r.getByRole('textbox', { name: 'Rating note' }).fill('Went well')
    await expect(r).toContainText('7 fields edited')
    await r.getByRole('button', { name: 'Update' }).click()
    await expect(r).toContainText(/All changes saved at/)
    await expect(r.getByText('New', { exact: true })).toHaveCount(0)

    // An empty project cannot be saved.
    await project.fill('')
    await r.getByRole('textbox', { name: 'Title' }).click()
    await expect(r.getByRole('alert')).toHaveText(
      'Choose or type a project. Every session belongs to one.'
    )
    await expect(r.getByRole('button', { name: 'Update' })).toBeDisabled()
    await r.getByRole('button', { name: 'Discard' }).click()
    await expect(project).toHaveValue('client-x')

    // Back keeps the list as it was, and the card shows the new title and project.
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await expect(page.getByText('Page 1 of 2 · 10 per page')).toBeVisible()
    await expect(cards(page).first()).toContainText('E2E title')
    await expect(cards(page).first()).toContainText('client-x')

    // A sync never changes user data.
    await page.getByRole('button', { name: /Sync now/ }).click()
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await cards(page).first().getByRole('button', { name: 'E2E title' }).click()
    await expect(r.getByRole('textbox', { name: 'Title' })).toHaveValue('E2E title')
    await expect(r.getByRole('button', { name: '4 of 5' })).toHaveAttribute('aria-pressed', 'true')
    await expect(r).toContainText('urgent')
    await expect(r).toContainText('Bug fix')

    // Leaving with unsaved edits asks first: sidebar, then Back.
    await r.getByRole('textbox', { name: 'Title' }).fill('Unsaved')
    await nav(page).getByRole('button', { name: 'Overview' }).click()
    const dialog = page.getByRole('dialog', { name: 'Leave without updating?' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    await expect(r.getByRole('textbox', { name: 'Title' })).toHaveValue('Unsaved')
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await dialog.getByRole('button', { name: 'Discard and leave' }).click()
    await expect(cards(page).first()).toContainText('E2E title')

    // Closing the window with unsaved edits asks too; Discard and leave closes it.
    await cards(page).first().getByRole('button', { name: 'E2E title' }).click()
    await r.getByRole('textbox', { name: 'Title' }).fill('Unsaved again')
    await expect
      .poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length))
      .toBe(1)
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    await expect(dialog).toBeVisible()
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
    await dialog.getByRole('button', { name: 'Keep editing' }).click()
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
    const closed = page.waitForEvent('close')
    await dialog.getByRole('button', { name: 'Discard and leave' }).click()
    await closed

    const text = errors.join('\n')
    expect(text).toBe('')
    expect(labelledSessions(join(env.userData, 'cognivo.db'))).toBe(1)
  } finally {
    await app.close()
  }

  // Everything is still there after a relaunch.
  app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await openSessions(page)
    await expect(cards(page).first()).toContainText('E2E title')
    await cards(page).first().getByRole('button', { name: 'E2E title' }).click()
    const r = rail(page)
    await expect(r.getByRole('combobox', { name: 'Project' })).toHaveValue('client-x')
    await expect(r.getByRole('combobox', { name: 'Task', exact: true })).toHaveValue('JIRA-1')
    await expect(r.getByRole('textbox', { name: 'Rating note' })).toHaveValue('Went well')
    expect(await page.locator('body').innerText()).not.toContain('SECRET_')
  } finally {
    await app.close()
  }
})

test('Session detail: skills, subagents and the other facts on Overview; the description is shown but never stored', async () => {
  test.setTimeout(90_000)
  // The newest session starts one subagent from a response attributed to the skill "prototype".
  const folder = join(env.project, 'sess-01', 'subagents')
  mkdirSync(folder, { recursive: true })
  const sub = readFileSync(join(root, 'tests/fixtures/sample-subagent-2.1.308.jsonl'), 'utf8')
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  writeFileSync(
    join(folder, 'agent-xyz.jsonl'),
    sub
      .replaceAll('sess-0001', 'sess-01')
      .replaceAll('2026-10-01', day)
      .replaceAll('"agent-xyz"', '"xyz"')
  )
  const meta = {
    agentType: 'Explore',
    toolUseId: 'toolu_sess-01_1',
    description: 'Invented subagent task'
  }
  writeFileSync(join(folder, 'agent-xyz.meta.json'), JSON.stringify(meta))

  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors = watchErrors(page)
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await openSessions(page)
    await cards(page).first().getByRole('button', { name: 'Invented session title' }).click()
    const overview = page.getByRole('tabpanel', { name: 'Overview' })
    const skills = overview.getByRole('table', { name: 'Tokens and estimated cost by skill' })
    await expect(skills).toContainText('prototype')
    await expect(skills).toContainText('subagents')
    const runs = overview.getByRole('table', { name: 'Subagent runs' })
    await expect(runs).toContainText('Explore')
    await expect(runs).toContainText('Invented subagent task')
    await expect(runs).toContainText('prototype')
    await expect(overview.getByRole('region', { name: 'Compactions' })).toContainText(
      'No compactions in this session.'
    )
    await expect(overview.getByRole('region', { name: 'Session details' })).toContainText('main')
    if (process.env['COGNIVO_SHOTS']) {
      const shot = (name: string) =>
        overview.screenshot({ path: join(process.env['COGNIVO_SHOTS']!, name) })
      await shot('light.png')
      await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
      await shot('dark.png')
    }
    // No page-level horizontal scroll.
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    expect(errors.join('\n')).toBe('')
  } finally {
    await app.close()
  }
  for (const f of ['cognivo.db', 'cognivo.db-wal'])
    if (existsSync(join(env.userData, f)))
      expect(readFileSync(join(env.userData, f)).includes('Invented subagent task')).toBe(false)
})

test('Session detail: Tools table, Spent on errors and the Calls view, kept across sessions and with the source file gone', async () => {
  test.setTimeout(120_000)
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors = watchErrors(page)
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await openSessions(page)
    const open = (index: number) =>
      cards(page).nth(index).getByRole('button', { name: 'Invented session title' }).click()

    // Overview: the Tools table has the rest rows, and Spent on errors shows an amount and a turn line.
    await open(0)
    const overview = page.getByRole('tabpanel', { name: 'Overview' })
    const tools = overview.getByRole('table', {
      name: 'Calls, errors, tokens and estimated cost by tool'
    })
    await expect(tools).toContainText('Several tools')
    const spent = overview.getByRole('region', { name: 'Spent on errors' })
    await expect(spent).toContainText('≈ $')
    await expect(spent).toContainText(/Turn #1 · .+ · ≈ \$/)

    // See these calls: the Turns tab, Calls, Errors pressed.
    await spent.getByRole('button', { name: 'See these calls' }).click()
    await expect(page.getByRole('tab', { name: 'Turns' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('radio', { name: 'Calls' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Errors', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(page.getByText(/^Showing \d+ of \d+ calls$/)).toBeVisible()
    const table = page.getByRole('table', { name: 'Tool calls' })
    await expect(table.getByText('✕ Errored').first()).toBeVisible()
    await expect(table.getByText('shared by 2 calls').first()).toBeVisible()
    const callRows = await table.getByRole('row').allTextContents()

    // All, then sort by response cost.
    await page.getByRole('button', { name: 'All', exact: true }).click()
    await expect(page.getByText(/^\d+ calls$/)).toBeVisible()
    const costHeader = page.getByRole('columnheader', { name: /Response cost/ })
    await expect(costHeader).toHaveAttribute('aria-sort', 'none')
    await costHeader.getByRole('button').click()
    await expect(costHeader).toHaveAttribute('aria-sort', 'descending')

    // The view, filters and sort are kept when another session is opened.
    await page.getByRole('button', { name: 'Errors', exact: true }).click()
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await open(1)
    await expect(page.getByRole('tab', { name: 'Turns' })).toHaveAttribute('aria-selected', 'true')
    await expect(page.getByRole('radio', { name: 'Calls' })).toBeChecked()
    await expect(page.getByRole('button', { name: 'Errors', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    await expect(page.getByRole('columnheader', { name: /Response cost/ })).toHaveAttribute(
      'aria-sort',
      'descending'
    )

    // The source file is gone and nothing is synced: the same calls are still listed.
    rmSync(join(env.project, 'sess-01.jsonl'))
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await open(0)
    await page.getByRole('columnheader', { name: /Time/ }).getByRole('button').click()
    const again = page.getByRole('table', { name: 'Tool calls' })
    await expect(again.getByText('✕ Errored').first()).toBeVisible()
    expect((await again.getByRole('row').allTextContents()).length).toBe(callRows.length)

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true)
    expect(errors.join('\n')).toBe('')
  } finally {
    await app.close()
  }
})

test('Sessions list: label filters, rating sort and search over labels, with the whole card opening the detail', async () => {
  test.setTimeout(90_000)
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors = watchErrors(page)
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await openSessions(page)

    // Label two sessions: clicking the card body (not the title) opens the detail.
    async function label(index: number, rating: string, tag: string, note: string): Promise<void> {
      await cards(page).nth(index).getByText('Main branch:').click()
      const r = rail(page)
      await r.getByRole('button', { name: `${rating} of 5` }).click()
      await r.getByRole('combobox', { name: 'Tags' }).fill(`${tag},`)
      await r.getByRole('textbox', { name: 'Rating note' }).fill(note)
      await r.getByRole('button', { name: 'Update' }).click()
      await expect(r).toContainText(/All changes saved at/)
      await page.getByRole('button', { name: '← Back to Sessions' }).click()
    }
    await label(0, '5', 'alpha', 'needle in a note')
    await label(1, '2', 'beta', 'plain')
    await expect(cards(page).first()).toContainText('Rated 5 of 5')
    await expect(cards(page).first()).toContainText('#alpha')
    await expect(cards(page).nth(2)).toContainText('Not rated')

    const filterButton = page.getByRole('button', { name: /^Filter/ })
    const panel = page.getByRole('dialog', { name: 'Filters' })
    const applied = page.getByRole('list', { name: 'Applied filters' })

    // Tag filter.
    await filterButton.click()
    await panel.getByRole('button', { name: 'beta' }).click()
    await expect(page.getByText(/Showing 1–1 of 1 session/)).toBeVisible()
    await expect(cards(page).first()).toContainText('Rated 2 of 5')
    await applied.getByRole('button', { name: 'Remove tag beta' }).click()

    // Rating range, then Not rated.
    await filterButton.click()
    await panel.getByRole('combobox', { name: 'Lowest' }).selectOption('4')
    await expect(page.getByText(/Showing 1–1 of 1 session/)).toBeVisible()
    await panel.getByRole('button', { name: 'Not rated' }).click()
    await expect(page.getByText(/Showing 1–10 of 10 sessions/)).toBeVisible()
    await panel.getByRole('button', { name: 'Clear all' }).click()

    // Sort by rating: rated first, highest first.
    await panel.getByRole('radio', { name: 'Rating' }).click()
    await panel.getByRole('button', { name: /^Show \d+ results$/ }).click()
    await expect(cards(page).nth(0)).toContainText('Rated 5 of 5')
    await expect(cards(page).nth(1)).toContainText('Rated 2 of 5')

    // Search over the rating note, and state kept across pages.
    await page.getByRole('searchbox', { name: 'Search sessions' }).fill('needle')
    await expect(page.getByText(/Showing 1–1 of 1 session/)).toBeVisible()
    await nav(page).getByRole('button', { name: 'Overview' }).click()
    await nav(page).getByRole('button', { name: 'Sessions' }).click()
    await expect(page.getByRole('searchbox', { name: 'Search sessions' })).toHaveValue('needle')
    await expect(applied).toContainText('Rating')
    await expect(page.getByText(/Showing 1–1 of 1 session/)).toBeVisible()

    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})
