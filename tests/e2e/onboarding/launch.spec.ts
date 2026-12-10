import { test, expect } from '@playwright/test'
import {
  consentStatus,
  countRows,
  createEnv,
  grantConsentAndSetUp,
  hashTree,
  launchApp,
  readSettings,
  removeEnv,
  seedSettings,
  TABLES,
  type TestEnv
} from '../support'

function expectNoRows(env: TestEnv): void {
  const counts = countRows(env)
  if (counts) for (const t of TABLES) expect(counts[t], t).toBe(0)
}

const MODAL = 'Before Cognivo reads anything'

let env: TestEnv
test.beforeEach(() => {
  env = createEnv()
})
test.afterEach(() => {
  removeEnv(env)
})

test('fresh start shows the consent modal over Overview and reads nothing', async () => {
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    const dialog = page.getByRole('dialog', { name: MODAL })
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
    // Non-dismissible: no close button, and Esc leaves it open.
    await expect(dialog.getByRole('button', { name: /close/i })).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await page.waitForTimeout(3000)
  } finally {
    await app.close()
  }
  expectNoRows(env)
  expect(consentStatus(env.userData)).not.toBe('granted')
})

test('Not now closes the modal in place, Settings is reachable, and nothing is imported', async () => {
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Not now' }).click()
    await page.getByRole('button', { name: 'Data & privacy', exact: true }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Data & privacy' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByText('Consent has not been granted yet.')).toBeVisible()
    await page.waitForTimeout(2000)
  } finally {
    await app.close()
  }
  expectNoRows(env)
  expect(consentStatus(env.userData)).not.toBe('granted')
})

test('Grant consent alone starts no sync; source setup imports, is sandboxed, leaves sources untouched', async () => {
  const before = hashTree(env.history)
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await page.getByRole('button', { name: 'Grant consent' }).click()
    await expect(page.getByRole('heading', { name: 'Where is your Claude history?' })).toBeVisible()
    // Consent is saved, but nothing has been read before the source step is completed.
    expect(consentStatus(env.userData)).toBe('granted')
    expect(countRows(env)?.sessions ?? 0).toBe(0)
    await page.getByRole('textbox', { name: 'Claude folder' }).fill(env.base)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
    await expect(page.getByRole('status')).toContainText(/Last synced/, {
      timeout: 20_000
    })

    const globals = await page.evaluate(() => ({
      req: typeof (window as unknown as { require?: unknown }).require,
      proc: typeof (window as unknown as { process?: unknown }).process
    }))
    expect(globals).toEqual({ req: 'undefined', proc: 'undefined' })

    const fetched = await page.evaluate(() =>
      fetch('https://example.com').then(
        () => 'ok',
        () => 'blocked'
      )
    )
    expect(fetched).toBe('blocked')
  } finally {
    await app.close()
  }
  const counts = countRows(env)
  expect(counts).not.toBeNull()
  for (const t of TABLES) expect(counts![t], t).toBeGreaterThan(0)
  expect(consentStatus(env.userData)).toBe('granted')
  const sources = readSettings(env.userData)?.['sources'] as Array<{ path: string }>
  expect(sources).toHaveLength(1)
  expect(hashTree(env.history)).toEqual(before)
})

test('restart skips consent and re-import is idempotent', async () => {
  let app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await grantConsentAndSetUp(page, env)
    await expect(page.getByRole('status')).toContainText(/Last synced/, {
      timeout: 20_000
    })
  } finally {
    await app.close()
  }
  const first = countRows(env)

  app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(page.getByRole('status')).toContainText(/Last synced/, {
      timeout: 20_000
    })
  } finally {
    await app.close()
  }
  expect(countRows(env)).toEqual(first)
})

test('seeded granted consent with a saved source syncs at startup without any modal', async () => {
  seedSettings(env.userData, {
    sources: [{ id: 'src-1', path: env.base, lastSyncedAt: null }]
  })
  const app = await launchApp(env)
  try {
    const page = await app.firstWindow()
    await expect(page.getByRole('status')).toContainText(/Last synced/, { timeout: 20_000 })
    await expect(page.getByRole('dialog')).toHaveCount(0)
  } finally {
    await app.close()
  }
  expect(countRows(env)?.sessions).toBeGreaterThan(0)
})
