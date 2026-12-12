import { test, expect, type Page } from '@playwright/test'
import { createEnv, launchApp, removeEnv, sourcesEnv, type TestEnv } from '../support'

let env: TestEnv
test.beforeEach(() => {
  env = createEnv('cognivo-e2e-a11y-')
})
test.afterEach(() => {
  removeEnv(env)
})

const insideDialog = (page: Page): Promise<boolean> =>
  page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))

test('keyboard walk: consent modal traps focus, grant, reach and cancel Delete database', async () => {
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    const dialog = page.getByRole('dialog', { name: 'Before Cognivo reads anything' })
    await expect(dialog).toBeVisible()

    // Focus never leaves the modal, forwards or backwards; Esc does nothing.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Tab')
      expect(await insideDialog(page)).toBe(true)
    }
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('Shift+Tab')
      expect(await insideDialog(page)).toBe(true)
    }
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()

    // Grant with the keyboard, then complete setup (prefilled path).
    await page.getByRole('button', { name: 'Grant consent' }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Where is your Claude history?' })).toBeVisible()
    expect(await insideDialog(page)).toBe(true)
    await page.getByRole('button', { name: 'Continue' }).focus()
    await expect(page.getByRole('button', { name: 'Continue' })).toBeEnabled()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // Navigate to Data & privacy and Tab to Delete database.
    await page.getByRole('button', { name: 'Data & privacy', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: 'Data & privacy' })).toBeFocused()
    let reached = false
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press('Tab')
      reached = await page.evaluate(
        () => document.activeElement?.textContent?.trim() === 'Delete database…'
      )
    }
    expect(reached).toBe(true)
    await page.keyboard.press('Enter')
    const del = page.getByRole('dialog', { name: 'Delete the database?' })
    await expect(del).toBeVisible()
    await expect(page.getByRole('textbox', { name: /Type DELETE/ })).toBeFocused()

    // Esc cancels and focus returns to the opener.
    await page.keyboard.press('Escape')
    await expect(del).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Delete database…' })).toBeFocused()
  } finally {
    await app.close()
  }
})

test('keyboard walk: pick a custom period with the calendar, then Esc returns focus', async () => {
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Grant consent' }).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Continue' }).focus()
    await expect(page.getByRole('button', { name: 'Continue' })).toBeEnabled()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)

    // The period chips are one Tab stop; the next stop is Custom….
    await page.getByRole('radio', { name: '30 days' }).focus()
    await page.keyboard.press('Tab')
    const trigger = page.getByRole('button', { name: 'Custom…' })
    await expect(trigger).toBeFocused()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: 'Choose a custom period' })
    await expect(dialog).toBeVisible()
    // Focus starts on today.
    await expect(dialog.locator('[aria-current="date"]')).toBeFocused()

    await page.keyboard.press('ArrowUp') // a week ago
    await page.keyboard.press('Enter')
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    await expect(dialog.getByText(/· 4 days$/)).toBeVisible()

    let onApply = false
    for (let i = 0; i < 6 && !onApply; i++) {
      await page.keyboard.press('Tab')
      onApply = await page.evaluate(() => document.activeElement?.textContent?.trim() === 'Apply')
    }
    expect(onApply).toBe(true)
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    const chip = page.getByRole('button', { name: /^Custom period, / })
    await expect(chip).toBeFocused()
    await expect(chip).toHaveAttribute('aria-pressed', 'true')

    // Reopen, then Esc closes without changing anything and focus returns to the chip.
    await page.keyboard.press('Enter')
    await expect(dialog).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(chip).toBeFocused()
  } finally {
    await app.close()
  }
})

test('keyboard walk: open a project, switch its tabs and open a session', async () => {
  const app = await launchApp(env, sourcesEnv(env))
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Grant consent' }).focus()
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: 'Continue' }).focus()
    await expect(page.getByRole('button', { name: 'Continue' })).toBeEnabled()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText(/Last synced/)).toBeVisible({ timeout: 20_000 })

    await page.getByRole('button', { name: 'Projects', exact: true }).focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1, name: 'Projects' })).toBeFocused()
    await page.getByRole('radio', { name: 'All history' }).focus()
    await page.keyboard.press('Space')
    const first = page.getByRole('main').getByRole('table').locator('tr[data-openable]').first()
    await expect(first).toBeVisible({ timeout: 20_000 })
    await first.focus()
    await page.keyboard.press('Enter')
    const tablist = page.getByRole('tablist', { name: 'Project views' })
    await expect(tablist).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('main').locator('h1')).toBeFocused()

    // Tab reaches the selected tab; arrows, End and Home switch tabs and move focus.
    let onTab = false
    for (let i = 0; i < 80 && !onTab; i++) {
      await page.keyboard.press('Tab')
      onTab = await page.evaluate(() => document.activeElement?.getAttribute('role') === 'tab')
    }
    expect(onTab).toBe(true)
    await expect(page.getByRole('tab', { name: 'Overview' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', { name: 'Breakdowns' })).toBeFocused()
    await expect(page.getByRole('tab', { name: 'Breakdowns' })).toHaveAttribute(
      'aria-selected',
      'true'
    )
    await page.keyboard.press('End')
    await expect(page.getByRole('tab', { name: 'Skills & subagents' })).toBeFocused()
    await page.keyboard.press('Home')
    await expect(page.getByRole('tab', { name: 'Overview' })).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(page.getByRole('tab', { name: /^Sessions/ })).toBeFocused()

    // Tab into the panel and open the first session with Enter.
    let onRow = false
    for (let i = 0; i < 40 && !onRow; i++) {
      await page.keyboard.press('Tab')
      onRow = await page.evaluate(
        () =>
          document.activeElement?.tagName === 'TR' &&
          document.activeElement.hasAttribute('data-openable')
      )
    }
    expect(onRow).toBe(true)
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '← Back to Sessions' })).toBeVisible({
      timeout: 20_000
    })
    await expect(page.getByRole('main').locator('h1')).toBeFocused()
  } finally {
    await app.close()
  }
})
