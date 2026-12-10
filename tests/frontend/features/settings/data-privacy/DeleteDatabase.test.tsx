import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Shell } from '@renderer/app/Shell'
import { installApi } from '../../../helpers/test-api'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

type Status = 'granted' | 'revoked' | 'not_granted' | 'outdated'

async function openPage(status: Status = 'granted') {
  const user = userEvent.setup()
  const api = installApi(status)
  api.data.summary.mockResolvedValue({ ok: false })
  render(<Shell />)
  await user.click(await screen.findByRole('button', { name: 'Data & privacy' }))
  await screen.findByRole('region', { name: 'Delete database' })
  return { user, api }
}

async function openDialog(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Delete database…' }))
  return screen.findByRole('dialog', { name: 'Delete the database?' })
}

describe('Delete database', () => {
  it.each(['granted', 'revoked', 'not_granted', 'outdated'] as const)(
    'is available when consent is %s',
    async (status) => {
      await openPage(status)
      const panel = screen.getByRole('region', { name: 'Delete database' })
      expect(panel.textContent).toContain('Keeps consent, sources, the retention setting and logs')
      expect(panel.textContent).toContain('never touched')
      expect(panel.textContent).toContain('relaunches automatically')
      expect(panel.textContent).toContain('revoke consent first')
      expect(
        within(panel).getByRole('button', { name: 'Delete database…' }).hasAttribute('disabled')
      ).toBe(false)
    }
  )

  it('dialog states deleted, kept and relaunch; confirm needs exact DELETE', async () => {
    const { user, api } = await openPage()
    const dialog = await openDialog(user)
    expect(dialog.textContent).toContain('all imported data and your labels and notes')
    expect(dialog.textContent).toContain('cannot be re-imported')
    expect(dialog.textContent).toContain('consent, sources, the retention setting and logs')
    expect(dialog.textContent).toContain('never touched')
    expect(dialog.textContent).toContain('relaunches automatically')
    const confirm = within(dialog).getByRole('button', { name: 'Delete and relaunch' })
    const input = within(dialog).getByLabelText(/Type/)
    for (const bad of ['', 'delete', 'DELETE ', 'DELET']) {
      await user.clear(input)
      if (bad) await user.type(input, bad)
      expect(confirm.hasAttribute('disabled')).toBe(true)
    }
    await user.click(confirm)
    expect(api.database.delete).not.toHaveBeenCalled()
    await user.clear(input)
    await user.type(input, 'DELETE')
    expect(confirm.hasAttribute('disabled')).toBe(false)
    expect(api.database.delete).not.toHaveBeenCalled()
  })

  it('cancel deletes nothing', async () => {
    const { user, api } = await openPage()
    const dialog = await openDialog(user)
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.database.delete).not.toHaveBeenCalled()
  })

  it('success shows the relaunching state with controls disabled', async () => {
    const { user, api } = await openPage()
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByLabelText(/Type/), 'DELETE')
    await user.click(within(dialog).getByRole('button', { name: 'Delete and relaunch' }))
    expect(api.database.delete).toHaveBeenCalledWith('DELETE')
    expect((await within(dialog).findByRole('status')).textContent).toBe('Relaunching Cognivo…')
    expect(within(dialog).getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(within(dialog).getByRole('button', { name: 'Deleting…' }).hasAttribute('disabled')).toBe(
      true
    )
  })

  it('is busy while the call is in flight', async () => {
    const { user, api } = await openPage()
    api.database.delete.mockReturnValue(new Promise(() => {}))
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByLabelText(/Type/), 'DELETE')
    await user.click(within(dialog).getByRole('button', { name: 'Delete and relaunch' }))
    expect((await within(dialog).findByRole('status')).textContent).toBe('Deleting the database…')
    expect(within(dialog).getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(
      true
    )
    expect(
      screen
        .getByRole('button', { name: 'Delete database…', hidden: true })
        .hasAttribute('disabled')
    ).toBe(true)
  })

  const failures: Array<[string, unknown, string]> = [
    [
      'sync_still_running',
      { ok: false, code: 'sync_still_running' },
      'A sync is still stopping. Try again in a moment.'
    ],
    [
      'delete_failed',
      { ok: false, code: 'delete_failed' },
      'The database could not be deleted. Quit and reopen Cognivo before doing anything else.'
    ],
    [
      'confirmation_required',
      { ok: false, code: 'confirmation_required' },
      'Cognivo could not delete the database. Quit and reopen Cognivo, then try again.'
    ]
  ]
  it.each(failures)('maps %s to an inline message', async (_name, result, text) => {
    const { user, api } = await openPage()
    api.database.delete.mockResolvedValue(result)
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByLabelText(/Type/), 'DELETE')
    await user.click(within(dialog).getByRole('button', { name: 'Delete and relaunch' }))
    const alert = await within(dialog).findByRole('alert')
    expect(alert.textContent).toContain(text)
    expect(within(dialog).getByRole('status').textContent).toBe('')
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: 'Cancel' }).hasAttribute('disabled')).toBe(
        false
      )
    )
  })

  it('a rejected call shows the generic message', async () => {
    const { user, api } = await openPage()
    api.database.delete.mockRejectedValue(new Error('database_unavailable'))
    const dialog = await openDialog(user)
    await user.type(within(dialog).getByLabelText(/Type/), 'DELETE')
    await user.click(within(dialog).getByRole('button', { name: 'Delete and relaunch' }))
    expect((await within(dialog).findByRole('alert')).textContent).toContain(
      'Cognivo could not delete the database. Quit and reopen Cognivo, then try again.'
    )
  })
})
