import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Shell } from '@renderer/app/Shell'
import { consentState, installApi } from '../../helpers/test-api'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const SETUP = { name: 'Where is your Claude history?' }

describe('first-time source setup in the consent pop-up', () => {
  it('shows setup after Grant for a first-time user, prefilled with the default', async () => {
    const user = userEvent.setup()
    const api = installApi('not_granted')
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    const dialog = await screen.findByRole('dialog', SETUP)
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
    const input = (await screen.findByLabelText('Claude folder')) as HTMLInputElement
    await waitFor(() => expect(input.value).toBe('/Users/me/.claude'))
    expect(api.import.start).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog', SETUP)).toBeTruthy()
  })

  it('Continue calls completeSetup once with the entered path, then closes', async () => {
    const user = userEvent.setup()
    const api = installApi('not_granted')
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    const input = (await screen.findByLabelText('Claude folder')) as HTMLInputElement
    await waitFor(() => expect(input.value).not.toBe(''))
    await user.clear(input)
    await user.type(input, '/custom/.claude')
    const cont = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement
    await waitFor(() => expect(cont.disabled).toBe(false))
    await user.click(cont)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.sources.completeSetup).toHaveBeenCalledTimes(1)
    expect(api.sources.completeSetup).toHaveBeenCalledWith('/custom/.claude')
    // Setup starts the sync in main, not the renderer.
    expect(api.import.start).not.toHaveBeenCalled()
  })

  it('shows the default as the placeholder and checks nothing until Continue', async () => {
    const user = userEvent.setup()
    const api = installApi('not_granted')
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    const input = (await screen.findByLabelText('Claude folder')) as HTMLInputElement
    await waitFor(() => expect(input.value).toBe('/Users/me/.claude'))
    expect(input.placeholder).toBe('/Users/me/.claude')
    await user.clear(input)
    await user.type(input, '/empty/.claude')
    expect(screen.queryByText(/No history found/)).toBeNull()
    expect(api.sources.completeSetup).not.toHaveBeenCalled()
    const cont = screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement
    expect(cont.disabled).toBe(false)
    await user.clear(input)
    expect(cont.disabled).toBe(true)
  })

  it('shows a completeSetup failure inline and stays open', async () => {
    const user = userEvent.setup()
    const api = installApi('not_granted')
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    api.sources.completeSetup.mockResolvedValue({ ok: false, code: 'nested' })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    const input = (await screen.findByLabelText('Claude folder')) as HTMLInputElement
    await waitFor(() => expect(input.value).not.toBe(''))
    const cont = screen.getByRole('button', { name: 'Continue' })
    await user.click(cont)
    expect((await screen.findByRole('alert')).textContent).toContain('overlaps')
    expect(screen.getByRole('dialog', SETUP)).toBeTruthy()
  })

  it('a returning user (sources exist) skips setup and starts no sync', async () => {
    const user = userEvent.setup()
    const api = installApi('revoked')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.sources.list).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', SETUP)).toBeNull()
    expect(api.sources.completeSetup).not.toHaveBeenCalled()
    expect(api.import.start).not.toHaveBeenCalled()
  })

  it('a policy-bump re-consent never shows setup, even with no sources', async () => {
    const user = userEvent.setup()
    const api = installApi('outdated')
    api.consent.get.mockResolvedValue(consentState('outdated', { policyVersion: 1 }))
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(api.sources.list).not.toHaveBeenCalled()
    expect(api.sources.completeSetup).not.toHaveBeenCalled()
    expect(api.import.start).not.toHaveBeenCalled()
  })

  it('Sources & sync shows the Sync now prompt after a returning re-grant', async () => {
    const user = userEvent.setup()
    const api = installApi('revoked')
    api.import.status.mockResolvedValue({
      state: 'idle',
      progress: null,
      summary: null,
      error: null,
      lastSyncedAt: null,
      sourcesChangedSinceSync: true
    })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await user.click(screen.getByRole('button', { name: 'Sources & sync' }))
    expect(await screen.findByText(/Sync now to read your history/)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Sync now' })).toHaveLength(2)
  })
})

describe('resume and re-grant feedback', () => {
  it('launch with consent granted and no sources resumes at source setup', async () => {
    const api = installApi('granted')
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    render(<Shell />)
    expect(await screen.findByRole('dialog', SETUP)).toBeTruthy()
    expect(screen.getByText(/Step 2 of 2/)).toBeTruthy()
    expect(api.consent.grant).not.toHaveBeenCalled()
  })

  it('shows Step 1 of 2 on first run, then Step 2 of 2 after Grant', async () => {
    const user = userEvent.setup()
    const api = installApi('not_granted')
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    render(<Shell />)
    expect((await screen.findByRole('dialog')).textContent).toContain('Step 1 of 2')
    await user.click(screen.getByRole('button', { name: 'Grant consent' }))
    expect((await screen.findByRole('dialog', SETUP)).textContent).toContain('Step 2 of 2')
  })

  it('a re-grant shows a confirmation and the last-sync age on the prompt', async () => {
    const user = userEvent.setup()
    const api = installApi('revoked')
    api.import.status.mockResolvedValue({
      state: 'idle',
      progress: null,
      summary: null,
      error: null,
      lastSyncedAt: new Date(Date.now() - 12 * 86_400_000).toISOString(),
      sourcesChangedSinceSync: true
    })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Grant consent' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await screen.findByText('Consent restored. Your data is visible again.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Sources & sync' }))
    expect((await screen.findAllByText(/Last synced 12 days ago/)).length).toBeGreaterThan(0)
    expect(screen.getByText(/Sync now to read your history/).textContent).toContain('12 days ago')
  })
})

describe('Overview no_sources', () => {
  it('points to Sources & sync', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    api.import.start.mockResolvedValue({ started: false, reason: 'no_sources' })
    render(<Shell />)
    await user.click((await screen.findAllByRole('button', { name: 'Sync now' }))[0])
    await user.click(await screen.findByRole('button', { name: 'Open Sources & sync' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Sources & sync' })).toBeTruthy()
  })
})
