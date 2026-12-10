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
