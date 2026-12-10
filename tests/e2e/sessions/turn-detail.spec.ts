import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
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
const TITLES = { fixture: 'Detail fixture session', long: 'Long detail session' }
const SECRET = 'SECRET_5D_PROMPT_WORD'
const titleLine = (sessionId: string, title: string): string =>
  `${JSON.stringify({ type: 'ai-title', sessionId, aiTitle: title })}\n`
let env: TestEnv
let mainFile: string
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-turn-detail-', { fixtures: false })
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
  // A fourth turn whose prompt carries a word that must never reach the database.
  appendFileSync(
    mainFile,
    `\n${JSON.stringify({
      type: 'user',
      uuid: 'ut9',
      timestamp: `${day}T10:09:00.000Z`,
      sessionId: ID,
      version: '2.1.308',
      cwd: '/home/test/project',
      gitBranch: 'main',
      entrypoint: 'cli',
      isSidechain: false,
      origin: { kind: 'human' },
      turnOrigin: 'human',
      message: { role: 'user', content: SECRET }
    })}\n`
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
const turn = (page: Page, n: number) =>
  turnRows(page)
    .filter({ hasText: `#${n}` })
    .first()
const chip = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const box = (page: Page) => page.getByRole('searchbox', { name: 'Find in this session' })
const status = (page: Page) => page.getByRole('search').locator('[aria-live]')

async function openTurns(page: Page, which: 'fixture' | 'long'): Promise<void> {
  await nav(page).getByRole('button', { name: 'Sessions' }).click()
  await page
    .getByRole('main')
    .getByRole('button', { name: TITLES[which], exact: true })
    .click({ timeout: 20_000 })
  await page.getByRole('tab', { name: 'Turns' }).click()
  await expect(chip(page, 'All')).toBeVisible({ timeout: 20_000 })
}

test('Expanded turn, Find, and Call to turn read from Claude’s file, and leave no text behind', async () => {
  test.setTimeout(180_000)
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await openTurns(page, 'fixture')

    // 1. Expanding a turn: the prompt, thinking (closed), a tool row with its outcome word, Edit blocks.
    await turn(page, 1).getByRole('button').first().click()
    const one = turn(page, 1)
    await expect(one.getByText('You', { exact: true })).toBeVisible()
    await expect(one).toContainText('SECRET_REPLY_ONE')
    await expect(one.getByText('✕ Errored')).toBeVisible()
    await expect(one.getByText('Result (error)')).toBeVisible()
    await expect(one.getByText('⊘ Rejected')).toBeVisible()
    await expect(one.getByText('old_string')).toBeVisible()
    await expect(one.getByText('SECRET_OLD')).toBeVisible()
    await expect(one.getByText('new_string')).toBeVisible()
    await expect(one.getByText('SECRET_NEW')).toBeVisible()
    const thinking = one.locator('details').first()
    await expect(thinking).not.toHaveAttribute('open', '')
    await thinking.getByText('Thinking', { exact: true }).click()
    await expect(one.getByText('SECRET_THINKING')).toBeVisible()

    // The subagent run in turn 2 shows its entries on request.
    await turn(page, 2).getByRole('button').first().click()
    const two = turn(page, 2)
    await expect(two.getByText('Subagent · Explore')).toBeVisible()
    await expect(two.getByText('SECRET_SUB_REPLY')).toHaveCount(0)
    await two.getByRole('button', { name: /View entries \(\d+\)/ }).click()
    await expect(two.getByText('SECRET_SUB_REPLY')).toBeVisible()
    await turn(page, 1).getByRole('button').first().click()
    await turn(page, 2).getByRole('button').first().click()

    // 2. Find: two turns hold the text; Enter steps; the open turn marks it; Escape clears.
    await box(page).fill('SECRET_FIND')
    await expect(status(page)).toHaveText('1 of 2 turns')
    await expect(turn(page, 1).locator('mark').first()).toBeVisible()
    await box(page).press('Enter')
    await expect(status(page)).toHaveText('2 of 2 turns')
    await expect(turn(page, 3).locator('mark').first()).toBeVisible()
    await box(page).press('Escape')
    await expect(box(page)).toHaveValue('')
    await expect(status(page)).toHaveText('')

    // 4. Call to turn: an errored call in the Calls view opens its turn and is outlined.
    await page.getByRole('radio', { name: 'Calls' }).click()
    await chip(page, 'Errors').click()
    await page.getByRole('row', { name: 'Open Bash call in turn #1' }).click()
    await expect(chip(page, 'All')).toHaveAttribute('aria-pressed', 'true')
    const bash = page.locator('[data-call="toolu_bash"]')
    await expect(bash).toBeInViewport()
    await expect(bash).toHaveClass(/outline-accent/)
    await expect(turn(page, 1).getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')

    // A call made inside a subagent opens the run around it.
    await page.getByRole('radio', { name: 'Calls' }).click()
    await chip(page, 'All').click()
    await page.getByRole('row', { name: /Open Grep call in turn #2/ }).click()
    await expect(page.locator('[data-call="toolu_sub"]')).toBeInViewport()
    await expect(turn(page, 2).getByRole('button', { name: /Hide entries/ })).toBeVisible()

    // 3. Find reaches a turn beyond the first page of a long session.
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await openTurns(page, 'long')
    await expect(page.getByText('Loaded 100 of 150')).toBeVisible()
    await box(page).fill('reply 140 0')
    await expect(status(page)).toHaveText('1 of 1 turn')
    const late = turn(page, 141)
    await expect(late.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true')
    await expect(late.locator('mark').first()).toBeInViewport()

    // 6. Privacy: no database file holds the text read, found or shown.
    await box(page).fill(SECRET)
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await openTurns(page, 'fixture')
    await box(page).fill(SECRET)
    await expect(status(page)).toHaveText('1 of 1 turn')
    await expect(turn(page, 4)).toContainText(SECRET)
    for (const f of readdirSync(env.userData).filter((n) => n.startsWith('cognivo.db'))) {
      expect(readFileSync(join(env.userData, f)).includes('SECRET_'), f).toBe(false)
    }

    // 5. Without Claude's file: Find says why it is off, and a call opens the stored row with the reason.
    rmSync(mainFile)
    await page.getByRole('button', { name: '← Back to Sessions' }).click()
    await openTurns(page, 'fixture')
    await expect(box(page)).toBeDisabled()
    await expect(page.getByText('Find needs message text, which is unavailable.')).toBeVisible()
    await page.getByRole('radio', { name: 'Calls' }).click()
    await page.getByRole('row', { name: 'Open Bash call in turn #1' }).click()
    await expect(turn(page, 1)).toContainText('Message text is unavailable for this turn')
    await expect(page.locator('[data-call]')).toHaveCount(0)
  } finally {
    await app.close()
  }
})
