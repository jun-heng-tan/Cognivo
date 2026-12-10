import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  createEnv,
  grantConsentAndSetUp,
  launchApp,
  readSettings,
  removeEnv,
  type TestEnv
} from '../support'

const MODEL = 'claude-opus-5-5'

let env: TestEnv

/** One session file with a user prompt and one assistant request per model: 1M output tokens each, no cost-state. */
function writeSession(sessionId: string, models: string[]): void {
  const rec = (type: string, uuid: string, parent: string | null, sec: number, message: object) =>
    JSON.stringify({
      type,
      uuid,
      parentUuid: parent,
      timestamp: `2026-10-01T10:00:${String(sec).padStart(2, '0')}.000Z`,
      sessionId,
      version: '2.1.308',
      cwd: '/home/test/project',
      entrypoint: 'cli',
      isSidechain: false,
      message
    })
  const lines = [rec('user', `${sessionId}-u`, null, 0, { role: 'user', content: 'hello' })]
  models.forEach((model, i) =>
    lines.push(
      rec('assistant', `${sessionId}-a${i}`, `${sessionId}-u`, i + 1, {
        id: `msg_${sessionId}_${i}`,
        model,
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'hi' }],
        usage: { input_tokens: 1000, output_tokens: 1_000_000 }
      })
    )
  )
  mkdirSync(env.project, { recursive: true })
  writeFileSync(join(env.project, `${sessionId}.jsonl`), lines.join('\n') + '\n')
}

test.beforeEach(() => {
  env = createEnv('cognivo-e2e-pricing-', { fixtures: false })
  // One session, one request, so only the price list decides cost.
  writeSession('sess-price', [MODEL])
})
test.afterEach(() => {
  removeEnv(env)
})

async function open(page: Page, name: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name }).click()
}

/** The Overview "Spend by model" row for a model, over all history. */
async function overviewRow(page: Page, model: string) {
  await open(page, 'Overview')
  await page.getByRole('radio', { name: 'All history' }).click()
  return page
    .getByRole('table', { name: 'Spend by model' })
    .getByRole('row', { name: new RegExp(model) })
}

/** The spend (in dollars) shown for the model in the Overview "Spend by model" table. */
async function overviewSpend(page: Page, model = MODEL): Promise<number> {
  const row = await overviewRow(page, model)
  await expect(row).toContainText(/\$\d/, { timeout: 20_000 })
  const m = (await row.innerText()).match(/\$([\d,]+(?:\.\d+)?)/)
  return Number((m as RegExpMatchArray)[1].replace(/,/g, ''))
}

test('custom price, stale banner, recalculate and reset', async () => {
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    const before = await overviewSpend(page)
    expect(before).toBeGreaterThan(0)

    await open(page, 'Pricing')
    const prices = page.getByRole('table', { name: 'Claude prices' })
    const opus = prices.getByRole('row', { name: /Claude Opus 5\.5/ })
    await expect(opus).toContainText('$20.00')
    await expect(page.getByText('Prices have changed.')).toHaveCount(0)

    await opus.getByRole('button', { name: /Edit/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Output', { exact: true }).fill('40')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(opus).toContainText('Custom')
    await expect(opus).toContainText('(default $20.00)')
    await expect(page.getByText('Prices have changed.')).toBeVisible()

    // Saving never recalculates, and the Overview says its costs are out of date.
    expect(await overviewSpend(page)).toBe(before)
    const stale = page.getByText(/Prices have changed since these costs were calculated/)
    await expect(stale).toBeVisible()
    await page.getByRole('button', { name: 'Open Pricing' }).click()
    await expect(page.getByRole('button', { name: 'Recalculate costs' })).toBeVisible()

    await page.getByRole('button', { name: 'Recalculate costs' }).click()
    await expect(page.getByText(/Costs recalculated/)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByText('Prices have changed.')).toHaveCount(0)
    expect(await overviewSpend(page)).toBeGreaterThan(before)
    await expect(stale).toHaveCount(0)

    await open(page, 'Pricing')
    await page.getByRole('button', { name: 'Reset all prices' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Reset all prices' }).click()
    await expect(page.getByText('Prices have changed.')).toBeVisible()
  } finally {
    await app.close()
  }
})

test('a custom price persists across a restart', async () => {
  let app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await open(page, 'Pricing')
    const opus = page
      .getByRole('table', { name: 'Claude prices' })
      .getByRole('row', { name: /Claude Opus 5\.5/ })
    await opus.getByRole('button', { name: /Edit/ }).click()
    await page.getByRole('dialog').getByLabel('Output', { exact: true }).fill('40')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await expect(opus).toContainText('Custom')
  } finally {
    await app.close()
  }
  app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await open(page, 'Pricing')
    const opus = page
      .getByRole('table', { name: 'Claude prices' })
      .getByRole('row', { name: /Claude Opus 5\.5/ })
    await expect(opus).toContainText('Custom')
    await expect(opus).toContainText('(default $20.00)')
  } finally {
    await app.close()
  }
})

test('a dated unknown model is detected once, priced by a custom price, and costed after recalculating', async () => {
  // Two dated variants of a model that is not in the price list: they must group under one id.
  writeSession('sess-new', ['claude-newmodel-20261101', 'claude-newmodel-20261215'])
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    const row = await overviewRow(page, 'claude-newmodel')
    await expect(row).toContainText('Not available', { timeout: 20_000 })
    await expect(row).toContainText('Unpriced model')
    const notice = page.getByText(/Some usage is from models without a price/)
    await expect(notice).toBeVisible()

    await open(page, 'Pricing')
    const detected = page.getByRole('table', { name: 'Detected models' })
    await expect(detected.getByRole('row')).toHaveCount(2) // header + one normalised model
    const newRow = detected.getByRole('row', { name: /claude-newmodel/ })
    await expect(newRow).toContainText('2')
    await newRow.getByRole('button', { name: /Set price/ }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Input', { exact: true }).fill('1')
    await dialog.getByLabel('Output', { exact: true }).fill('10')
    await dialog.getByLabel('Cache write (5 min)', { exact: true }).fill('1')
    await dialog.getByLabel('Cache write (1 hour)', { exact: true }).fill('1')
    await dialog.getByLabel('Cache read', { exact: true }).fill('0.1')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(detected).toHaveCount(0)

    await page.getByRole('button', { name: 'Recalculate costs' }).click()
    await expect(page.getByText(/Costs recalculated/)).toBeVisible({ timeout: 20_000 })

    // 2 requests x (1M output x $10/M + 1,000 input x $1/M) = $20.002
    expect(await overviewSpend(page, 'claude-newmodel')).toBeCloseTo(20, 1)
    await expect(notice).toHaveCount(0)
  } finally {
    await app.close()
  }
})

test('an invalid custom price in settings.json is ignored and survives a sync', async () => {
  let app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
  } finally {
    await app.close()
  }
  // A hand edit with a negative rate: ignored, but only Reset may remove it from the file.
  const settings = readSettings(env.userData) as {
    lastSyncedAt?: string
    pricing: { overrides: Record<string, unknown> }
  }
  settings.pricing.overrides['claude-opus-5-5'] = { output: -1 }
  writeFileSync(join(env.userData, 'settings.json'), JSON.stringify(settings))
  const syncedBefore = settings.lastSyncedAt

  app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await open(page, 'Pricing')
    const opus = page
      .getByRole('table', { name: 'Claude prices' })
      .getByRole('row', { name: /Claude Opus 5\.5/ })
    await expect(opus).toContainText('$20.00')
    await expect(opus).not.toContainText('Custom')

    // The startup sync stamps lastSyncedAt: a settings write unrelated to pricing.
    await expect
      .poll(() => readSettings(env.userData)?.['lastSyncedAt'], { timeout: 20_000 })
      .not.toBe(syncedBefore)

    const after = readSettings(env.userData) as { pricing: { overrides: Record<string, unknown> } }
    expect(after.pricing.overrides).toEqual({ 'claude-opus-5-5': { output: -1 } })
  } finally {
    await app.close()
  }
})
