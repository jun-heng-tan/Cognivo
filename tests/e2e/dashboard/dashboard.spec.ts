import { test, expect, type Locator } from '@playwright/test'
import { createEnv, grantConsentAndSetUp, launchApp, removeEnv, type TestEnv } from '../support'

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-dash-')
})
test.afterEach(() => {
  removeEnv(env)
})

test('consent, then dashboard figures, range switch and Sync now', async () => {
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))

    await grantConsentAndSetUp(page, env)
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()

    // Fixture sessions are dated 2026-10-01, so All time always contains them.
    await page.getByRole('radio', { name: 'All history' }).click()
    await expect(page.getByRole('radio', { name: 'All history' })).toHaveAttribute(
      'aria-checked',
      'true'
    )
    await expect(page.getByText(/Oct 1, 2026 to /)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Spend per day' })).toBeVisible({
      timeout: 20_000
    })
    await expect(page.getByRole('heading', { name: 'Token usage' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Spend by model' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main' })).toContainText(
      'Runs only on this computer.'
    )
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    await page.getByRole('radio', { name: 'Today' }).click()
    await expect(page.getByText(/Oct 1, 2026 to /)).toHaveCount(0)

    await page.getByRole('radio', { name: 'All history' }).click()
    await expect(page.getByRole('heading', { name: 'Spend per day' })).toBeVisible()
    await page.getByRole('button', { name: /Sync now/ }).click()
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('radio', { name: 'All history' })).toHaveAttribute(
      'aria-checked',
      'true'
    )

    const text = await page.locator('body').innerText()
    expect(text).not.toContain('SECRET_')
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('certainty marks: three types, rule in a tooltip on hover and focus', async () => {
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const errors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))

    await grantConsentAndSetUp(page, env)
    await page.getByRole('radio', { name: 'All history' }).click()
    await expect(page.getByRole('heading', { name: 'Spend per day' })).toBeVisible({
      timeout: 20_000
    })

    // KPI cards (first in the page content, not the sidebar): the mark shares the label's top row.
    const kpiMark = (label: string): Locator =>
      page
        .getByRole('main')
        .getByText(label, { exact: true })
        .first()
        .locator('xpath=..')
        .locator('[aria-describedby]')
    const spendMark = kpiMark('Spend')
    await expect(spendMark).toHaveText('estimated')
    await expect(kpiMark('Sessions')).toHaveText('measured')

    // Only the three types remain, and there are no click disclosures.
    const body = page.locator('body')
    await expect(body).not.toContainText(/derived|activity only|official/i)
    await expect(page.locator('details')).toHaveCount(0)

    // The rule shows on hover and hides again when the pointer leaves.
    const tipId = await spendMark.getAttribute('aria-describedby')
    const tip = page.locator(`[id="${tipId}"]`)
    await expect(tip).toHaveRole('tooltip')
    await expect(tip).toBeHidden()
    await spendMark.hover()
    await expect(tip).toBeVisible()
    await expect(tip).toContainText('sessions that have ended')
    // A translucent dark overlay, shown above the mark.
    const [tipBox, markBox] = [await tip.boundingBox(), await spendMark.boundingBox()]
    expect(tipBox!.y + tipBox!.height).toBeLessThanOrEqual(markBox!.y)
    const bg = await tip.evaluate((el) => getComputedStyle(el).backgroundColor)
    expect(bg).toMatch(/[/,]\s*0\.85\)$/)
    await page.mouse.move(0, 0)
    await expect(tip).toBeHidden()

    // It also shows on keyboard focus.
    await spendMark.focus()
    await expect(tip).toBeVisible()
    await spendMark.blur()
    await expect(tip).toBeHidden()

    expect(errors).toEqual([])
  } finally {
    await app.close()
  }
})

test('custom period: pick, view, empty range, remembered after restart', async () => {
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
    // All history teaches the calendar where the history starts (fixture day: Oct 1, 2026).
    await page.getByRole('radio', { name: 'All history' }).click()
    await expect(page.getByRole('heading', { name: 'Spend per day' })).toBeVisible({
      timeout: 20_000
    })

    const dialog = page.getByRole('dialog', { name: 'Choose a custom period' })
    async function pick(first: string, last: string): Promise<void> {
      await page.getByRole('button', { name: /^Custom/ }).click()
      await expect(dialog).toBeVisible()
      // Independent of today's date: step back until October 2026 is on screen.
      for (let i = 0; i < 36; i++) {
        if ((await dialog.getByRole('grid', { name: 'October 2026' }).count()) > 0) break
        await dialog.getByRole('button', { name: 'Previous month' }).click()
      }
      await dialog.getByRole('button', { name: first, exact: true }).click()
      await dialog.getByRole('button', { name: last, exact: true }).click()
      await dialog.getByRole('button', { name: 'Apply' }).click()
      await expect(dialog).toHaveCount(0)
    }

    await pick('Thursday, October 1, 2026', 'Saturday, October 3, 2026')
    const chip = page.getByRole('button', { name: 'Custom period, Oct 1 – Oct 3, 2026' })
    await expect(chip).toHaveAttribute('aria-pressed', 'true')
    for (const name of ['Today', '7 days', '30 days', 'All history']) {
      await expect(page.getByRole('radio', { name })).toHaveAttribute('aria-checked', 'false')
    }
    await expect(page.getByText(/^Oct 1, 2026 to Oct 3, 2026$/)).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Spend per day' })).toBeVisible()

    await pick('Saturday, October 10, 2026', 'Monday, October 12, 2026')
    await expect(page.getByText('No usage to show yet')).toBeVisible()
    expect(errors).toEqual([])
  } finally {
    await app.close()
  }

  // Restart with the same profile: the custom period is still selected.
  app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await expect(
      page.getByRole('button', { name: 'Custom period, Oct 10 – Oct 12, 2026' })
    ).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 })
    await expect(page.getByText('No usage to show yet')).toBeVisible()
  } finally {
    await app.close()
  }
})
