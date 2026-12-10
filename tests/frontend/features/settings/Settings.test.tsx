import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Shell } from '@renderer/app/Shell'
import { installApi } from '../../helpers/test-api'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const LABEL = {
  not_granted: 'Not granted',
  granted: 'Granted',
  revoked: 'Revoked',
  outdated: 'Outdated'
} as const

describe('Settings in every consent state', () => {
  for (const status of ['not_granted', 'granted', 'revoked', 'outdated'] as const) {
    it(`is reachable when ${status}`, async () => {
      const user = userEvent.setup()
      installApi(status)
      render(<Shell />)
      await screen.findByRole('navigation').catch(() => null)
      await user.click(await screen.findByRole('button', { name: 'Data & privacy' }))
      expect(screen.getByRole('heading', { level: 1, name: 'Data & privacy' })).toBeTruthy()
      const panel = await screen.findByRole('region', { name: 'Consent' })
      expect(within(panel).getByText(LABEL[status], { selector: 'td' })).toBeTruthy()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.queryAllByRole('button', { name: 'Grant consent' }).length > 0).toBe(
        status === 'not_granted' || status === 'outdated'
      )
      await user.click(screen.getByRole('button', { name: 'Diagnostics' }))
      expect(screen.getByRole('heading', { level: 1, name: 'Diagnostics' })).toBeTruthy()
    })
  }
})

describe('Data & privacy consent section', () => {
  it('revokes only after confirmation, with the exact wording', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Data & privacy' }))
    await user.click(await screen.findByRole('button', { name: 'Revoke consent' }))
    expect(api.consent.revoke).not.toHaveBeenCalled()
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Syncing stops.')
    expect(dialog.textContent).toContain('No data is deleted.')
    expect(dialog.textContent).toContain('stays hidden until you grant consent again')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(api.consent.revoke).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Revoke consent' }))
    await user.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Revoke consent' })
    )
    expect(api.consent.revoke).toHaveBeenCalledTimes(1)
    expect(await screen.findAllByRole('button', { name: 'Re-grant consent' })).toHaveLength(2)
  })

  it('Grant from the notice shows details, grants, and starts no sync', async () => {
    const user = userEvent.setup()
    const api = installApi('revoked')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Data & privacy' }))
    const notice = (await screen.findByText(/consent was revoked/i)).closest(
      '[role="status"]'
    ) as HTMLElement
    await user.click(within(notice).getByRole('button', { name: 'Re-grant consent' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('full working-directory paths')
    await user.click(within(dialog).getByRole('button', { name: 'Grant consent' }))
    expect(api.consent.grant).toHaveBeenCalledTimes(1)
    expect(api.import.start).not.toHaveBeenCalled()
    expect(await screen.findByRole('button', { name: 'Revoke consent' })).toBeTruthy()
  })
})

describe('Diagnostics', () => {
  it('shows values and reveals the log folder', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Diagnostics' }))
    expect(await screen.findByText('/Users/me/Logs/Cognivo')).toBeTruthy()
    expect(screen.getByText('0.4.0')).toBeTruthy()
    expect(screen.getByText('12')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Reveal in Finder' }))
    expect(api.diagnostics.reveal).toHaveBeenCalledTimes(1)
  })

  it('shows Unavailable for a null schema version', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    api.diagnostics.info.mockResolvedValue({
      logFolder: '/l',
      appVersion: '1',
      dbSchemaVersion: null
    })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Diagnostics' }))
    expect(await screen.findByText('Unavailable')).toBeTruthy()
  })
})
