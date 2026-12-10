import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import App from '@renderer/App'
import { Recovery } from '@renderer/features/recovery/Recovery'
import { emptyDashboard } from '@renderer/features/dashboard/test-data'

const reset = vi.fn()
const quit = vi.fn()
const bootGet = vi.fn()

beforeEach(() => {
  reset.mockResolvedValue({ ok: true })
  quit.mockResolvedValue({ ok: true })
  bootGet.mockResolvedValue({ state: 'ok' })
  ;(window as unknown as { api: unknown }).api = {
    ping: vi.fn(),
    boot: { get: bootGet },
    recovery: { reset, quit },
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
    import: {
      status: vi.fn().mockResolvedValue({
        state: 'idle',
        progress: null,
        summary: null,
        error: null,
        lastSyncedAt: null
      }),
      start: vi.fn()
    },
    dashboard: { get: vi.fn().mockResolvedValue(emptyDashboard()) }
  }
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('Recovery', () => {
  it.each([
    ['cannot_open', 'Cognivo cannot open its database', 'DB_OPEN_FAILED'],
    ['migration_failed', 'Cognivo could not update its database', 'DB_MIGRATION_FAILED'],
    ['newer_version', 'This database is from a newer Cognivo', 'DB_NEWER_VERSION']
  ] as const)('renders %s', (code, title, display) => {
    render(<Recovery code={code} />)
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeTruthy()
    expect(screen.getByText(display)).toBeTruthy()
    expect(screen.getAllByText(/rebuilt from Claude's files/).length).toBeGreaterThan(0)
    expect(screen.getByText(/settings and logs are kept/)).toBeTruthy()
  })

  it('offers Quit only for newer_version', async () => {
    const { unmount } = render(<Recovery code="cannot_open" />)
    expect(screen.queryByRole('button', { name: 'Quit' })).toBeNull()
    unmount()
    render(<Recovery code="newer_version" userVersion={13} appSchemaVersion={12} />)
    expect(screen.getByText(/schema 13, this app supports 12/)).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Quit' }))
    expect(quit).toHaveBeenCalledTimes(1)
  })

  it('requires confirmation before reset', async () => {
    const user = userEvent.setup()
    render(<Recovery code="cannot_open" />)
    await user.click(screen.getByRole('button', { name: 'Reset database and relaunch' }))
    expect(reset).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(reset).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Reset database and relaunch' }))
    await user.click(screen.getByRole('button', { name: 'Reset and relaunch' }))
    expect(reset).toHaveBeenCalledTimes(1)
  })

  it('shows an inline error and re-enables buttons when reset fails', async () => {
    reset.mockRejectedValue(new Error('EACCES /Users/x/secret.db'))
    const user = userEvent.setup()
    render(<Recovery code="cannot_open" />)
    await user.click(screen.getByRole('button', { name: 'Reset database and relaunch' }))
    await user.click(screen.getByRole('button', { name: 'Reset and relaunch' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('could not be reset')
    expect(document.body.textContent).not.toContain('EACCES')
    expect(document.body.textContent).not.toContain('/Users/')
    const btn = screen.getByRole('button', { name: 'Reset database and relaunch' })
    expect((btn as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows an error when quit is refused', async () => {
    quit.mockResolvedValue({ ok: false })
    render(<Recovery code="newer_version" />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Quit' }))
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
})

describe('App boot', () => {
  it('renders Recovery when boot says recovery', async () => {
    bootGet.mockResolvedValue({ state: 'recovery', code: 'migration_failed' })
    render(<App />)
    expect(await screen.findByText('DB_MIGRATION_FAILED')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Overview' })).toBeNull()
  })

  it('treats a boot failure as cannot_open', async () => {
    bootGet.mockRejectedValue(new Error('boom'))
    render(<App />)
    expect(await screen.findByText('DB_OPEN_FAILED')).toBeTruthy()
  })

  it('shows loading while boot is pending', () => {
    bootGet.mockReturnValue(new Promise(() => {}))
    render(<App />)
    expect(screen.getByRole('status').textContent).toBe('Loading')
  })

  it('renders the normal app when ok', async () => {
    render(<App />)
    expect(await screen.findByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
  })
})
