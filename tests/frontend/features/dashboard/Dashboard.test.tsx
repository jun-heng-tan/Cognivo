import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@renderer/App'
import { Dashboard } from '@renderer/features/dashboard/Dashboard'
import { emptyDashboard, fullDashboard } from '@renderer/features/dashboard/test-data'

const dashboardGet = vi.fn()
const importStatus = vi.fn()
const importStart = vi.fn()

const status = (over: object = {}) => ({
  state: 'done',
  progress: null,
  summary: { sessions: 5 },
  error: null,
  lastSyncedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
  ...over
})

beforeEach(() => {
  localStorage.clear()
  dashboardGet.mockResolvedValue({ ok: true, data: fullDashboard() })
  importStatus.mockResolvedValue(status())
  importStart.mockResolvedValue({ started: true })
  ;(window as unknown as { api: unknown }).api = {
    ping: vi.fn(),
    boot: { get: vi.fn().mockResolvedValue({ state: 'ok' }) },
    consent: {
      get: vi.fn().mockResolvedValue({
        status: 'granted',
        grantedAt: null,
        policyVersion: 1,
        currentPolicyVersion: 1
      }),
      grant: vi.fn(),
      revoke: vi.fn()
    },
    import: { status: importStatus, start: importStart },
    dashboard: { get: dashboardGet },
    leaveGuard: {
      setUnsaved: vi.fn().mockResolvedValue(undefined),
      confirm: vi.fn().mockResolvedValue(undefined),
      onLeaveRequested: vi.fn(() => () => undefined)
    },
    log: { write: vi.fn() }
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  vi.useRealTimers()
})

describe('dashboard', () => {
  it('defaults to 30 days and refetches when the range changes', async () => {
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    expect(dashboardGet).toHaveBeenLastCalledWith({ range: '30d' })
    await user.click(screen.getByRole('radio', { name: 'All history' }))
    expect(dashboardGet).toHaveBeenLastCalledWith({ range: 'all' })
    expect(localStorage.getItem('cognivo.range')).toBe('all')
  })

  it('restores a remembered range and falls back to 30d on junk', async () => {
    localStorage.setItem('cognivo.range', '7d')
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    expect(dashboardGet).toHaveBeenCalledWith({ range: '7d' })
    cleanup()
    dashboardGet.mockClear()
    localStorage.setItem('cognivo.range', 'bogus')
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    expect(dashboardGet).toHaveBeenCalledWith({ range: '30d' })
  })

  it('applies a custom period, unchecks the presets, and goes back to a preset', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 31, 13, 0) })
    const user = userEvent.setup()
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    await user.click(screen.getByRole('button', { name: 'Custom…' }))
    const dialog = screen.getByRole('dialog', { name: 'Choose a custom period' })
    await user.click(within(dialog).getByRole('button', { name: 'Tuesday, October 20, 2026' }))
    await user.click(within(dialog).getByRole('button', { name: 'Thursday, October 22, 2026' }))
    await user.click(within(dialog).getByRole('button', { name: 'Apply' }))
    expect(dashboardGet).toHaveBeenLastCalledWith({
      range: 'custom',
      from: '2026-10-20',
      to: '2026-10-22'
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    const chip = screen.getByRole('button', { name: 'Custom period, Oct 20 – Oct 22, 2026' })
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    for (const r of screen.getAllByRole('radio'))
      expect(r.getAttribute('aria-checked')).toBe('false')
    expect(screen.getByRole('radio', { name: 'Today' }).tabIndex).toBe(0)
    expect(localStorage.getItem('cognivo.range')).toBe('custom')

    await user.click(screen.getByRole('radio', { name: '7 days' }))
    expect(dashboardGet).toHaveBeenLastCalledWith({ range: '7d' })
    expect(screen.getByRole('button', { name: 'Custom…' }).getAttribute('aria-pressed')).toBe(
      'false'
    )
  })

  it('restores a remembered custom period', async () => {
    localStorage.setItem('cognivo.range', 'custom')
    localStorage.setItem(
      'cognivo.range.custom',
      JSON.stringify({ from: '2026-09-01', to: '2026-09-30' })
    )
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    expect(dashboardGet).toHaveBeenCalledWith({
      range: 'custom',
      from: '2026-09-01',
      to: '2026-09-30'
    })
    expect(screen.getByRole('button', { name: 'Custom period, Sep 1 – Sep 30, 2026' })).toBeTruthy()
  })

  it('shows reasons instead of zero for unavailable values', async () => {
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    expect(screen.getByText('No tool calls were made in this range.')).toBeTruthy()
    expect(screen.getAllByText('Not available').length).toBeGreaterThan(0)
    expect(screen.queryByText('0.0%')).toBeNull()
    expect(screen.queryByText(/published prices/)).toBeNull()
  })

  it('shows an empty state with a Sync now action', async () => {
    dashboardGet.mockResolvedValue({ ok: true, data: emptyDashboard() })
    const user = userEvent.setup()
    render(<App />)
    const heading = await screen.findByRole('heading', { name: 'No usage to show yet' })
    const empty = heading.parentElement as HTMLElement
    await user.click(within(empty).getByRole('button', { name: 'Sync now' }))
    expect(importStart).toHaveBeenCalledTimes(1)
  })

  it('shows an error with a retry', async () => {
    dashboardGet.mockRejectedValueOnce(new Error('x'))
    const user = userEvent.setup()
    render(<App />)
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('heading', { name: 'Spend per day' })).toBeTruthy()
  })
})

describe('overview layout', () => {
  it('shows the sidebar with Overview, Sessions, Projects and the settings pages, the page header and the real ranges', async () => {
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    const nav = screen.getByRole('navigation', { name: 'Main' })
    expect(within(nav).getAllByRole('button')).toHaveLength(8)
    expect(within(nav).getByRole('button', { name: 'Overview' }).getAttribute('aria-current')).toBe(
      'page'
    )
    expect(nav.textContent).toMatch(/Runs only on this computer\. Last read 3 hours ago\./)
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
    expect(screen.getByText('Where your spend went, and whether it was worth it.')).toBeTruthy()
    expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual([
      'Today',
      '7 days',
      '30 days',
      'All history'
    ])
  })

  it('renders the prototype sections and drops recent sessions', async () => {
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    for (const name of [
      'Spend by session health',
      'Good vs Poor (your ratings)',
      'Spend by project',
      'Spend by model',
      'Token usage',
      'Your current usage window',
      'Summary'
    ]) {
      expect(screen.getByRole('heading', { name })).toBeTruthy()
    }
    expect(screen.queryByText('Recent sessions')).toBeNull()
    expect(screen.queryByText(/Refactor the parser/)).toBeNull()
    expect(screen.getAllByRole('heading', { name: 'Not available yet' }).length).toBe(3)
  })

  it('shows an out-of-date costs banner only when costs are stale', async () => {
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    expect(screen.queryByText(/Prices have changed/)).toBeNull()
    cleanup()
    dashboardGet.mockResolvedValue({ ok: true, data: { ...fullDashboard(), costsStale: true } })
    render(<App />)
    expect(
      await screen.findByText(/Prices have changed since these costs were calculated/)
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Pricing' })).toBeTruthy()
  })

  it('the stale banner action opens Pricing', async () => {
    dashboardGet.mockResolvedValue({ ok: true, data: { ...fullDashboard(), costsStale: true } })
    const onOpenPricing = vi.fn()
    render(
      <Dashboard
        range={{ range: '30d' }}
        refreshKey={0}
        canSync
        onSync={vi.fn()}
        onLoaded={vi.fn()}
        lastSyncedAt={null}
        now={Date.now()}
        onOpenPricing={onOpenPricing}
      />
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Open Pricing' }))
    expect(onOpenPricing).toHaveBeenCalledTimes(1)
  })

  it('uses hourly bars for Today', async () => {
    dashboardGet.mockResolvedValue({
      ok: true,
      data: fullDashboard({
        range: {
          id: 'today',
          fromIso: '2026-10-31T00:00:00.000Z',
          toIso: '2026-10-31T12:00:00.000Z',
          granularity: 'hour',
          timeZone: 'UTC'
        }
      })
    })
    render(<App />)
    expect(await screen.findByRole('heading', { name: 'Spend per hour' })).toBeTruthy()
  })
})

describe('sync button', () => {
  it('shows last synced and starts a sync', async () => {
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText('Last synced 3 hours ago')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(importStart).toHaveBeenCalledTimes(1)
  })

  it('says Not synced yet', async () => {
    importStatus.mockResolvedValue(status({ lastSyncedAt: null, state: 'cancelled' }))
    render(<App />)
    expect(await screen.findByText('Not synced yet')).toBeTruthy()
  })

  it('shows progress and ignores presses while running', async () => {
    importStatus.mockResolvedValue(
      status({
        state: 'running',
        progress: { filesDone: 12, filesTotal: 40, bytesDone: 1, bytesTotal: 2 }
      })
    )
    const user = userEvent.setup()
    render(<App />)
    expect(await screen.findByText('Syncing 12 of 40 files')).toBeTruthy()
    const button = screen.getByRole('button', { name: /Syncing/ })
    expect(button.getAttribute('aria-busy')).toBe('true')
    await user.click(button)
    expect(importStart).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: /cancel/i })).toBeNull()
  })

  it('refetches the dashboard when a run finishes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    importStatus.mockResolvedValueOnce(status({ state: 'running', progress: null }))
    render(<App />)
    await screen.findByRole('heading', { name: 'Spend per day' })
    const before = dashboardGet.mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500)
    })
    expect(dashboardGet.mock.calls.length).toBeGreaterThan(before)
  })

  it('shows a plain-language error banner', async () => {
    importStatus.mockResolvedValue(status({ state: 'error', error: 'disk full' }))
    render(<App />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('did not finish')
    expect(alert.textContent).toContain('Choose Sync now')
  })
})
