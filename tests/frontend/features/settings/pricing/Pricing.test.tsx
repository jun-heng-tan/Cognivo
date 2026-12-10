import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PricingGetResult, PricingRow } from '@shared/ipc-contract'
import { Shell } from '@renderer/app/Shell'
import { STALE_TEXT } from '@renderer/features/settings/pricing/RecalculateBanner'
import { installApi } from '../../../helpers/test-api'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const rates = (input = 5, output = 25) => ({
  input,
  output,
  cacheWrite5m: 6.25,
  cacheWrite1h: 10,
  cacheRead: 0.5
})

const row = (extra: Partial<PricingRow> = {}): PricingRow => ({
  modelId: 'claude-opus-4-7',
  label: 'Claude Opus 4.7',
  family: 'opus',
  defaults: rates(),
  custom: null,
  effective: rates(),
  bundled: true,
  ...extra
})

const result = (extra: Partial<PricingGetResult> = {}): PricingGetResult => ({
  loadError: null,
  asOf: '2026-05-01',
  sourceUrl: 'https://claude.com/pricing',
  models: [row(), row({ modelId: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', family: 'haiku' })],
  rules: {
    models: { 'claude-opus-4-7': { fastMultiplier: 6 } },
    webSearchPerRequest: 0.01,
    inferenceGeoMultiplier: { us: 1.1 }
  },
  detected: [],
  costState: 'current',
  recalc: null,
  lastRecalculatedAt: null,
  ...extra
})

async function openPage(
  get: PricingGetResult = result(),
  status: 'granted' | 'revoked' = 'granted'
) {
  const user = userEvent.setup()
  const api = installApi(status)
  api.pricing.get.mockResolvedValue(get)
  render(<Shell />)
  await user.click(await screen.findByRole('button', { name: 'Pricing' }))
  return { user, api }
}

async function openEditor(
  user: ReturnType<typeof userEvent.setup>,
  name: string | RegExp = /^Edit\s*Claude Opus 4\.7/
) {
  await user.click(await screen.findByRole('button', { name }))
  return screen.getByRole('dialog')
}

describe('Pricing page', () => {
  it('lists Pricing in Setup & control after Sources & sync', async () => {
    installApi('granted')
    render(<Shell />)
    const names = (await screen.findAllByRole('button')).map((b) => b.textContent)
    expect(names.indexOf('Pricing')).toBe(names.indexOf('Sources & sync') + 1)
  })

  it('shows rows with five rates, markers, intro and rules', async () => {
    await openPage(
      result({
        models: [
          row({ custom: { input: 4 }, effective: rates(4) }),
          row({ modelId: 'claude-haiku-4-5', label: 'Claude Haiku 4.5' })
        ]
      })
    )
    const table = await screen.findByRole('table', { name: 'Claude prices' })
    expect(within(table).getByText('Claude Opus 4.7', { selector: 'b' })).toBeTruthy()
    expect(within(table).getByText('claude-opus-4-7', { selector: 'code' })).toBeTruthy()
    for (const h of [
      'Input',
      'Output',
      'Cache write (5 min)',
      'Cache write (1 hour)',
      'Cache read'
    ])
      expect(
        within(table).getAllByText(new RegExp(`^${h.replace(/[()]/g, '\\$&')}, \\$/MTok`)).length
      ).toBe(1)
    expect(within(table).getByText('Custom')).toBeTruthy()
    expect(within(table).getByText('(default $5.00)')).toBeTruthy()
    expect(within(table).getAllByText('Default').length).toBeGreaterThan(4)
    expect(screen.getByRole('button', { name: /^Reset\s*Claude Opus 4.7/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Reset\s*Claude Haiku 4.5/ })).toBeNull()
    expect(screen.getByText(/estimates at API list prices/)).toBeTruthy()
    expect(screen.getByText(/Pro and Max subscribers do not pay/)).toBeTruthy()
    expect(screen.getByText(/2026-05-01/)).toBeTruthy()
    expect(screen.getByText('https://claude.com/pricing')).toBeTruthy()
    expect(screen.getByText(/other AI providers are planned/i)).toBeTruthy()
    expect(screen.getByText('Web search: $0.01 per request.')).toBeTruthy()
    expect(screen.getByText('Data residency (us): ×1.1.')).toBeTruthy()
  })

  it('blocks Save on empty, negative and over-precise values', async () => {
    const { user, api } = await openPage()
    const dialog = await openEditor(user)
    const input = within(dialog).getByLabelText('Input')
    await user.clear(input)
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText('Input is required.')).toBeTruthy()
    await user.type(input, '-1')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText('Input must be 0 or more.')).toBeTruthy()
    await user.clear(input)
    await user.type(input, '1.23456')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getByText('Input can have at most 4 decimal places.')).toBeTruthy()
    expect(api.pricing.setRates).not.toHaveBeenCalled()
    expect(api.pricing.resetModel).not.toHaveBeenCalled()
  })

  it('Cancel discards edits', async () => {
    const { user, api } = await openPage()
    const dialog = await openEditor(user)
    await user.type(within(dialog).getByLabelText('Input'), '9')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.pricing.setRates).not.toHaveBeenCalled()
  })

  it('saves only the rates that differ from the default and never recalculates', async () => {
    const { user, api } = await openPage()
    const dialog = await openEditor(user)
    const input = within(dialog).getByLabelText('Input')
    await user.clear(input)
    await user.type(input, '4.5')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.pricing.setRates).toHaveBeenCalledWith('claude-opus-4-7', { input: 4.5 })
    )
    expect(api.pricing.recalculate).not.toHaveBeenCalled()
    await waitFor(() => expect(api.pricing.get.mock.calls.length).toBeGreaterThan(1))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('resets the model when nothing differs from the default', async () => {
    const { user, api } = await openPage()
    const dialog = await openEditor(user)
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.pricing.resetModel).toHaveBeenCalledWith('claude-opus-4-7'))
    expect(api.pricing.setRates).not.toHaveBeenCalled()
  })

  it('shows server errors from setRates', async () => {
    const { user, api } = await openPage()
    api.pricing.setRates.mockResolvedValue({
      ok: false,
      errors: [{ field: 'output', code: 'negative' }]
    })
    const dialog = await openEditor(user)
    const input = within(dialog).getByLabelText('Output')
    await user.clear(input)
    await user.type(input, '3')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Output must be 0 or more.')).toBeTruthy()
  })

  it('resets one model without confirmation', async () => {
    const { user, api } = await openPage(
      result({ models: [row({ custom: { input: 4 }, effective: rates(4) })] })
    )
    await user.click(await screen.findByRole('button', { name: /^Reset\s*Claude Opus 4.7/ }))
    await waitFor(() => expect(api.pricing.resetModel).toHaveBeenCalledWith('claude-opus-4-7'))
    expect(api.pricing.recalculate).not.toHaveBeenCalled()
  })

  it('resets all prices after confirmation', async () => {
    const { user, api } = await openPage(
      result({ models: [row({ custom: { input: 4 }, effective: rates(4) })] })
    )
    await user.click(await screen.findByRole('button', { name: 'Reset all prices' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain(
      'Reset all prices to the defaults? Your custom prices will be removed. Costs change after you recalculate.'
    )
    expect(api.pricing.resetAll).not.toHaveBeenCalled()
    await user.click(within(dialog).getByRole('button', { name: 'Reset all prices' }))
    await waitFor(() => expect(api.pricing.resetAll).toHaveBeenCalled())
  })

  it('shows detected models and requires all five rates for a new price', async () => {
    const { user, api } = await openPage(
      result({
        detected: [
          { modelId: 'mystery-1', state: 'unpriced', fallbackModelId: null, requestCount: 12 },
          {
            modelId: 'claude-opus-9',
            state: 'fallback',
            fallbackModelId: 'claude-opus-4-7',
            requestCount: 3
          }
        ]
      })
    )
    const table = await screen.findByRole('table', { name: 'Detected models' })
    expect(within(table).getByText('Unpriced: usage from this model has no cost')).toBeTruthy()
    expect(within(table).getByText('Using Claude Opus 4.7 prices')).toBeTruthy()
    expect(within(table).getByText('12')).toBeTruthy()
    await user.click(within(table).getByRole('button', { name: /^Set price\s*for mystery-1/ }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByLabelText('Input'), '1')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(within(dialog).getAllByText(/is required\./)).toHaveLength(4)
    expect(api.pricing.setRates).not.toHaveBeenCalled()
    for (const l of ['Output', 'Cache write (5 min)', 'Cache write (1 hour)', 'Cache read'])
      await user.type(within(dialog).getByLabelText(l), '2')
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.pricing.setRates).toHaveBeenCalledWith('mystery-1', {
        input: 1,
        output: 2,
        cacheWrite5m: 2,
        cacheWrite1h: 2,
        cacheRead: 2
      })
    )
  })

  it('hides detected models when they are null (no consent)', async () => {
    await openPage(result({ detected: null }), 'revoked')
    await screen.findByRole('table', { name: 'Claude prices' })
    expect(screen.queryByRole('table', { name: 'Detected models' })).toBeNull()
  })

  it('shows the exact banner text only when costs are out of date', async () => {
    const { api } = await openPage(result({ costState: 'stale' }))
    const banner = await screen.findByText(STALE_TEXT, { exact: false })
    expect(banner.textContent).toContain(
      'Prices have changed. Costs shown elsewhere in Cognivo still use the previous prices.'
    )
    expect(banner.textContent).toContain('Past cost figures will change.')
    expect(
      (await screen.findByRole('button', { name: 'Recalculate costs' })).hasAttribute('disabled')
    ).toBe(false)
    expect(api.pricing.recalculate).not.toHaveBeenCalled()
  })

  it('does not show the banner when costs are current', async () => {
    await openPage(result({ lastRecalculatedAt: new Date().toISOString() }))
    await screen.findByRole('table', { name: 'Claude prices' })
    expect(screen.queryByText(/Prices have changed/)).toBeNull()
    expect(screen.getByText(/Costs recalculated/)).toBeTruthy()
  })

  it('recalculates on click without a confirmation dialog', async () => {
    const { user, api } = await openPage(result({ costState: 'stale' }))
    api.pricing.recalculate.mockResolvedValue({ ok: true })
    await user.click(await screen.findByRole('button', { name: 'Recalculate costs' }))
    expect(api.pricing.recalculate).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows progress while a recalculation runs and disables Sync now', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    api.pricing.get.mockResolvedValue(result({ costState: 'stale' }))
    api.import.status.mockResolvedValue({
      state: 'running',
      job: 'recalculate',
      progress: null,
      recalc: { sessionsDone: 3, sessionsTotal: 10 },
      summary: null,
      error: null,
      lastSyncedAt: null,
      sourcesChangedSinceSync: false
    })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Pricing' }))
    expect(await screen.findByText('Recalculating costs: 3 of 10 sessions')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Recalculating…' }).hasAttribute('disabled')).toBe(
      true
    )
    await user.click(screen.getByRole('button', { name: 'Overview' }))
    const sync = await screen.findByRole('button', { name: /Sync/ })
    expect(sync.hasAttribute('disabled')).toBe(true)
  })

  it('disables recalculation while a sync runs', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    api.pricing.get.mockResolvedValue(result({ costState: 'stale' }))
    api.import.status.mockResolvedValue({
      state: 'running',
      job: 'sync',
      progress: { filesDone: 1, filesTotal: 4 },
      recalc: null,
      summary: null,
      error: null,
      lastSyncedAt: null,
      sourcesChangedSinceSync: false
    })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Pricing' }))
    const btn = await screen.findByRole('button', { name: 'Waiting for sync to finish' })
    expect(btn.hasAttribute('disabled')).toBe(true)
  })

  it('disables recalculation without consent and says why', async () => {
    await openPage(result({ costState: 'stale', detected: null }), 'revoked')
    const btn = await screen.findByRole('button', {
      name: 'Grant consent in Data & privacy to recalculate'
    })
    expect(btn.hasAttribute('disabled')).toBe(true)
    expect(screen.getByText(/Prices have changed/)).toBeTruthy()
  })

  it('shows a short error when recalculation fails and allows another try', async () => {
    const { user, api } = await openPage(result({ costState: 'stale' }))
    api.pricing.recalculate.mockResolvedValue({ ok: false, code: 'busy' })
    await user.click(await screen.findByRole('button', { name: 'Recalculate costs' }))
    expect(await screen.findByText(/Costs could not be recalculated/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Recalculate costs' }).hasAttribute('disabled')).toBe(
      false
    )
  })

  it('shows a message when prices could not be loaded', async () => {
    await openPage(result({ loadError: 'bundled_unreadable', models: [], rules: null }))
    expect(await screen.findByText('Prices could not be loaded')).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Claude prices' })).toBeNull()
  })
})
