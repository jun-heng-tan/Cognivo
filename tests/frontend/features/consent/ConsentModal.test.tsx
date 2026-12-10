import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Shell } from '@renderer/app/Shell'
import { ConsentModal } from '@renderer/features/consent/ConsentModal'
import { consentState, installApi } from '../../helpers/test-api'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('ConsentModal', () => {
  it('shows the details and has no way to dismiss it', async () => {
    const user = userEvent.setup()
    const onGrant = vi.fn()
    render(<ConsentModal onGrant={onGrant} onNotNow={vi.fn()} />)
    const dialog = screen.getByRole('dialog', { name: 'Before Cognivo reads anything' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(dialog.textContent).toContain('session titles')
    expect(dialog.textContent).toContain('full working-directory paths')
    expect(dialog.textContent).toContain('the labels and notes you enter')
    expect(dialog.textContent).toContain('On this device only')
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    await user.keyboard('{Escape}')
    await user.click(dialog.parentElement as HTMLElement)
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(onGrant).not.toHaveBeenCalled()
  })

  it('offers Not now, Quit app (first run only) and what still works', async () => {
    const user = userEvent.setup()
    const onNotNow = vi.fn()
    const onQuit = vi.fn()
    render(<ConsentModal onGrant={vi.fn()} onNotNow={onNotNow} onQuit={onQuit} firstRun />)
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Step 1 of 2')
    expect(dialog.textContent).toContain('Delete database, Retention and Diagnostics still work')
    await user.click(screen.getByRole('button', { name: 'Quit app' }))
    await user.click(screen.getByRole('button', { name: 'Not now' }))
    expect(onQuit).toHaveBeenCalledTimes(1)
    expect(onNotNow).toHaveBeenCalledTimes(1)
  })

  it('has no Quit app or step indicator when it is not the first run', () => {
    render(<ConsentModal onGrant={vi.fn()} onNotNow={vi.fn()} />)
    expect(screen.queryByRole('button', { name: 'Quit app' })).toBeNull()
    expect(screen.queryByText(/Step 1 of 2/)).toBeNull()
  })

  it('shows an inline alert when grant fails and stays open', async () => {
    const user = userEvent.setup()
    render(<ConsentModal onGrant={() => Promise.reject(new Error('x'))} />)
    await user.click(screen.getByRole('button', { name: 'Grant consent' }))
    expect((await screen.findByRole('alert')).textContent).toContain('could not save')
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
})

describe('Shell consent gating', () => {
  for (const status of ['not_granted', 'revoked', 'outdated'] as const) {
    it(`Overview shows the pop-up when ${status}`, async () => {
      const api = installApi(status)
      render(<Shell />)
      expect(await screen.findByRole('dialog')).toBeTruthy()
      expect(api.dashboard.get).not.toHaveBeenCalled()
    })
  }

  it('Overview shows no pop-up when granted', async () => {
    installApi('granted')
    render(<Shell />)
    await screen.findAllByRole('radio')
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('Grant closes the pop-up and does not start a sync', async () => {
    const user = userEvent.setup()
    const api = installApi('not_granted')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.consent.grant).toHaveBeenCalledTimes(1)
    expect(api.import.start).not.toHaveBeenCalled()
  })

  it('Not now closes the pop-up in place and shows the inline blocked state', async () => {
    const user = userEvent.setup()
    installApi('not_granted')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
    expect(screen.getByText('Consent has not been granted yet.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Grant consent' })).toBeTruthy()
    // The link shows off the Data & privacy page; there is no separate button for it.
    expect(screen.getByRole('button', { name: 'Open Data & privacy' })).toBeTruthy()
    expect(screen.getByText(/for more information/)).toBeTruthy()
  })

  it('the pop-up is not re-shown after navigating away and back', async () => {
    const user = userEvent.setup()
    installApi('not_granted')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    await user.click(screen.getByRole('button', { name: 'Data & privacy' }))
    await user.click(screen.getByRole('button', { name: 'Overview' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Grant consent' })).toBeTruthy()
  })

  it('Quit app is offered on the first run only', async () => {
    const api = installApi('not_granted')
    const user = userEvent.setup()
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Quit app' }))
    expect(api.quit).toHaveBeenCalledTimes(1)
  })

  it('revoked and outdated pop-ups have no Quit app', async () => {
    installApi('revoked')
    render(<Shell />)
    await screen.findByRole('dialog')
    expect(screen.queryByRole('button', { name: 'Quit app' })).toBeNull()
  })

  it('a no_consent dashboard result refreshes consent and shows the pop-up', async () => {
    const api = installApi('granted')
    api.dashboard.get.mockResolvedValue({ ok: false, error: 'no_consent' })
    api.consent.get
      .mockResolvedValueOnce(consentState('granted'))
      .mockResolvedValue(consentState('revoked'))
    render(<Shell />)
    expect(await screen.findByRole('dialog')).toBeTruthy()
    expect(screen.queryByText('The dashboard could not be loaded. Choose Try again.')).toBeNull()
  })
})

describe('shared consent banner', () => {
  it('shows the more-info link on other Settings pages, not on Data & privacy', async () => {
    const user = userEvent.setup()
    installApi('revoked')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Not now' }))
    await user.click(screen.getByRole('button', { name: 'Sources & sync' }))
    await user.click(screen.getByRole('button', { name: 'Open Data & privacy' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Data & privacy' })).toBeTruthy()
    expect(screen.getByText('Consent was revoked.')).toBeTruthy()
    expect(screen.queryByText(/for more information/)).toBeNull()
  })
})
