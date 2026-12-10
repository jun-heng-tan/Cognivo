import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, type Page } from '@playwright/test'
import { writeSyntheticTranscript } from '../../helpers/synthetic-history'
import {
  createEnv,
  grantConsentAndSetUp,
  launchApp,
  removeEnv,
  root,
  type TestEnv
} from '../support'

const ID = 'sess-tr'
const LONG = 'sess-long'
const TITLES = { fixture: 'Turns fixture session', long: 'Long synthetic session' }
/** An ai-title record, so each session card can be found by its title. */
const titleLine = (sessionId: string, title: string): string =>
  `${JSON.stringify({ type: 'ai-title', sessionId, aiTitle: title })}\n`
let env: TestEnv
let mainFile: string
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-turns-', { fixtures: false })
  const fx = join(root, 'tests/fixtures')
  const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
  const dated = (name: string): string =>
    readFileSync(join(fx, name), 'utf8').replaceAll('2026-10-01', day)
  const subs = join(env.project, ID, 'subagents')
  mkdirSync(subs, { recursive: true })
  mainFile = join(env.project, `${ID}.jsonl`)
  writeFileSync(mainFile, dated('transcript-2.1.308.jsonl'))
  writeFileSync(join(subs, 'agent-ag1.jsonl'), dated('transcript-subagent-2.1.308.jsonl'))
  writeFileSync(
    join(subs, 'agent-ag1.meta.json'),
    JSON.stringify({
      agentType: 'Explore',
      toolUseId: 'toolu_agent',
      description: 'Find the redirect'
    })
  )
  appendFileSync(mainFile, titleLine(ID, TITLES.fixture))
  const longFile = join(env.project, `${LONG}.jsonl`)
  writeSyntheticTranscript(longFile, LONG, 150, 1, 64)
  appendFileSync(longFile, titleLine(LONG, TITLES.long))
})
test.afterEach(() => {
  removeEnv(env)
})

const nav = (page: Page) => page.getByRole('navigation', { name: 'Main' })
const turnRows = (page: Page) => page.getByRole('list', { name: 'Turns' }).getByRole('listitem')
const chip = (page: Page, name: string) => page.getByRole('button', { name, exact: true })

/** Opens a session's Turns tab, finding its card by title. */
async function openTurns(page: Page, which: 'fixture' | 'long'): Promise<void> {
  await nav(page).getByRole('button', { name: 'Sessions' }).click()
  await page
    .getByRole('main')
    .getByRole('button', { name: TITLES[which], exact: true })
    .click({ timeout: 20_000 })
  await page.getByRole('tab', { name: 'Turns' }).click()
  await expect(chip(page, 'All')).toBeVisible({ timeout: 20_000 })
}

test('Turns: rows with previews and figures, progressive loading, kept filters and the missing-file fallback', async () => {
  test.setTimeout(180_000)
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    // The fixture session: Session start, then three numbered turns with their prompt previews.
    await openTurns(page, 'fixture')
    const list = page.getByRole('list', { name: 'Turns' })
    await expect(page.getByText('4 turns')).toBeVisible()
    await expect(turnRows(page)).toHaveCount(4)
    await expect(list).toContainText('Session start')
    await expect(list).toContainText(/\d+ entries before your first prompt/)
    await expect(list).toContainText('SECRET_FIND first prompt')
    await expect(list).toContainText('#1')
    await expect(list).toContainText('#3')
    await expect(list).toContainText('⟲ Compaction')
    await expect(list).toContainText('⑂ Subagent')
    // The errored turn says so in words.
    await expect(turnRows(page).filter({ hasText: '#1' })).toContainText('errored')

    // Expanding reads the turn from Claude's file (the full expanded turn is checked in turn-detail.spec.ts).
    const first = turnRows(page).filter({ hasText: '#1' }).getByRole('button')
    await first.click()
    await expect(first).toHaveAttribute('aria-expanded', 'true')
    await expect(turnRows(page).filter({ hasText: '#1' })).toContainText('SECRET_REPLY_ONE')
    await first.click()
    await expect(first).toHaveAttribute('aria-expanded', 'false')

    // Filters: Errors, then the tool picker, then Slash commands.
    await chip(page, 'Errors').click()
    await expect(page.getByText('Showing 1 of 4 turns')).toBeVisible()
    await expect(turnRows(page)).toHaveCount(1)
    await chip(page, 'All').click()
    await chip(page, 'Tool calls ▾').click()
    await page
      .getByRole('dialog', { name: 'Tools' })
      .getByRole('checkbox', { name: /Grep/ })
      .check()
    await expect(page.getByText('Showing 1 of 4 turns')).toBeVisible()
    await page.keyboard.press('Escape')
    await chip(page, 'All').click()
    await chip(page, 'Slash commands').click()
    await expect(page.getByText('Showing 1 of 4 turns')).toBeVisible()
    await expect(page.getByRole('list', { name: 'Turns' })).toContainText('Session start')

    // A filter is kept when another session is opened, and All clears it.
    await chip(page, 'Errors').click()
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await openTurns(page, 'long')
    await expect(chip(page, 'Errors')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('No turns match these filters.')).toBeVisible()
    await chip(page, 'All').click()
    await expect(chip(page, 'Errors')).toHaveAttribute('aria-pressed', 'false')

    // A long session loads 100 turns, then the rest on demand.
    await expect(page.getByText('Loaded 100 of 150')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Load more' })).toBeVisible()
    // Scrolling to the end loads the next page by itself.
    await page
      .getByRole('list', { name: 'Turns' })
      .evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect(page.getByText('Loaded 150 of 150')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0)

    // Without Claude's file the rows come from stored figures and say why the text is missing. This fixture's
    // Session start holds no response or call, so no figures are stored for it and it has no row.
    rmSync(mainFile)
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await openTurns(page, 'fixture')
    await expect(page.getByText('Message text is unavailable.')).toBeVisible()
    await expect(page.getByText('Prompt text unavailable').first()).toBeVisible()
    await expect(chip(page, 'Slash commands')).toBeDisabled()
    await expect(turnRows(page)).toHaveCount(3)
    const row = turnRows(page).filter({ hasText: '#1' })
    await row.getByRole('button').click()
    await expect(row).toContainText('Message text is unavailable for this turn')
    await expect(row).toContainText('Stored figures')
    await chip(page, 'Errors').click()
    await expect(page.getByText('Showing 1 of 3 turns')).toBeVisible()
  } finally {
    await app.close()
  }
})
