import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Shell } from '@renderer/app/Shell'
import { installApi } from '../../../helpers/test-api'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const summary = {
  dbSizeBytes: 5 * 1024 * 1024,
  sessions: 1200,
  messages: 45000,
  labelledSessions: 37,
  sessionsWithUnpricedUsage: 3,
  sessionsWithoutActivityTime: 2,
  oldestActivity: '2026-01-05T10:00:00.000Z',
  newestActivity: '2026-11-10T10:00:00.000Z'
}

async function openPage(status: 'granted' | 'revoked' | 'not_granted' = 'granted') {
  const user = userEvent.setup()
  const api = installApi(status)
  api.data.summary.mockResolvedValue({ ok: true, data: summary })
  render(<Shell />)
  await user.click(await screen.findByRole('button', { name: 'Data & privacy' }))
  await screen.findByRole('region', { name: 'Retention' })
  return { user, api }
}

async function pick(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(screen.getByRole('radio', { name }))
}

describe('Stored on this computer', () => {
  it('shows the figures', async () => {
    await openPage()
    const panel = await screen.findByRole('region', { name: 'Stored on this computer' })
    await within(panel).findByText('5.0 MB')
    expect(panel.textContent).toContain('1,200')
    expect(panel.textContent).toContain('45,000')
    expect(panel.textContent).toContain('Sessions with unpriced usage')
    expect(panel.textContent).toContain('cost is not fully counted')
    expect(panel.textContent).toContain('Sessions with your labels or notes')
    expect(panel.textContent).toContain('37')
    expect(panel.textContent).toContain('Sessions without activity time')
    expect(panel.textContent).toContain('retention never removes these')
    expect(panel.textContent).toContain('Oldest to newest activity')
    expect(panel.textContent).toMatch(/Jan \d+, 2026 to Nov \d+, 2026/)
  })

  it('omits the no-activity-time stat when zero', async () => {
    const { api } = await openPage()
    api.data.summary.mockResolvedValue({
      ok: true,
      data: { ...summary, sessionsWithoutActivityTime: 0 }
    })
    cleanup()
    render(<Shell />)
    await userEvent.click(await screen.findByRole('button', { name: 'Data & privacy' }))
    const panel = await screen.findByRole('region', { name: 'Stored on this computer' })
    await within(panel).findByText('5.0 MB')
    expect(panel.textContent).not.toContain('without activity time')
  })

  it('is hidden and not requested when consent was never given', async () => {
    const { api } = await openPage('not_granted')
    const panel = await screen.findByRole('region', { name: 'Stored on this computer' })
    expect(panel.textContent).toContain('Hidden until consent is granted')
    expect(api.data.summary).not.toHaveBeenCalled()
  })

  it('when revoked shows only the session count and size, and Delete it now opens the confirmation', async () => {
    const { user, api } = await openPage('revoked')
    const panel = await screen.findByRole('region', { name: 'Stored on this computer' })
    await within(panel).findByText(/still stored on this device/)
    expect(api.data.summary).toHaveBeenCalled()
    expect(panel.textContent).toContain('1,200 sessions')
    expect(panel.textContent).toContain('5.0 MB')
    expect(panel.textContent).not.toContain('45,000')
    expect(panel.textContent).not.toContain('Oldest activity')
    await user.click(within(panel).getByRole('button', { name: 'Delete it now' }))
    expect(await screen.findByRole('dialog', { name: 'Delete the database?' })).toBeTruthy()
  })
})

describe('Retention', () => {
  it('is a labelled radio group with the options and statements', async () => {
    await openPage()
    const group = screen.getByRole('radiogroup', { name: 'Keep data for' })
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => r.textContent)
    ).toEqual(['Forever', '30 days', '90 days', '180 days', '365 days', 'Custom'])
    expect(within(group).getByRole('radio', { name: 'Forever' }).getAttribute('aria-checked')).toBe(
      'true'
    )
    const panel = screen.getByRole('region', { name: 'Retention' })
    expect(panel.textContent).toContain('whole sessions')
    expect(panel.textContent).toContain(
      'Longer periods bring back anything still in Claude’s files. Anything Claude has already removed cannot be recovered.'.replace(
        '’',
        "'"
      )
    )
    expect(panel.textContent).toContain('Deletion is permanent')
  })

  it('validates custom days', async () => {
    const { user, api } = await openPage()
    await pick(user, 'Custom')
    const input = screen.getByLabelText('Custom number of days')
    const save = screen.getByRole('button', { name: 'Save retention' })
    for (const bad of ['', '0', '1.5', '36501', 'abc', '-3']) {
      await user.clear(input)
      if (bad) await user.type(input, bad)
      expect(save.hasAttribute('disabled')).toBe(true)
      expect(input.getAttribute('aria-invalid')).toBe('true')
    }
    expect(screen.getByText(/whole number of days from 1 to 36,500/)).toBeTruthy()
    await user.clear(input)
    await user.type(input, '36500')
    expect(save.hasAttribute('disabled')).toBe(false)
    expect(api.retention.preview).not.toHaveBeenCalled()
  })

  it('shorter with sessions needs typed DELETE, shows the count, then saves with confirm', async () => {
    const { user, api } = await openPage()
    api.retention.preview.mockResolvedValue({
      ok: true,
      sessionsToDelete: 12,
      direction: 'shorter'
    })
    api.retention.save.mockResolvedValue({ ok: true, sessionsDeleted: 12, direction: 'shorter' })
    await pick(user, '90 days')
    await user.click(screen.getByRole('button', { name: 'Save retention' }))
    const dialog = await screen.findByRole('dialog', { name: 'Delete 12 sessions?' })
    expect(api.retention.preview).toHaveBeenCalledWith(90)
    expect(api.retention.save).not.toHaveBeenCalled()
    expect(dialog.textContent).toContain('cannot be undone')
    expect(dialog.textContent).toContain('consent, sources and logs')
    const confirm = within(dialog).getByRole('button', { name: 'Delete 12 sessions' })
    expect(confirm.hasAttribute('disabled')).toBe(true)
    await user.type(within(dialog).getByLabelText(/Type/), 'DELETE')
    await user.click(confirm)
    expect(api.retention.save).toHaveBeenCalledWith(90, 'DELETE')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.data.summary.mock.calls.length).toBeGreaterThan(1)
  })

  it('cancelling the delete dialog saves nothing', async () => {
    const { user, api } = await openPage()
    api.retention.preview.mockResolvedValue({ ok: true, sessionsToDelete: 2, direction: 'shorter' })
    await pick(user, '30 days')
    await user.click(screen.getByRole('button', { name: 'Save retention' }))
    await user.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(api.retention.save).not.toHaveBeenCalled()
  })

  it('shorter with zero sessions saves directly without confirm', async () => {
    const { user, api } = await openPage()
    api.retention.preview.mockResolvedValue({ ok: true, sessionsToDelete: 0, direction: 'shorter' })
    api.retention.save.mockResolvedValue({ ok: true, sessionsDeleted: 0, direction: 'shorter' })
    await pick(user, '365 days')
    await user.click(screen.getByRole('button', { name: 'Save retention' }))
    await screen.findByText('Current: 365 days')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.retention.save).toHaveBeenCalledWith(365, undefined)
  })

  it('longer explains the re-import, never sends confirm, then prompts Sync now', async () => {
    const { user, api } = await openPage()
    api.retention.get.mockResolvedValue({ days: 30 })
    cleanup()
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Data & privacy' }))
    await screen.findByText('Current: 30 days')
    api.retention.preview.mockResolvedValue({ ok: true, sessionsToDelete: 0, direction: 'longer' })
    api.retention.save.mockResolvedValue({ ok: true, sessionsDeleted: 0, direction: 'longer' })
    await pick(user, '90 days')
    await user.click(screen.getByRole('button', { name: 'Save retention' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keep data for 90 days?' })
    expect(dialog.textContent).toContain('Nothing is deleted now')
    expect(dialog.textContent).toContain('next sync re-imports')
    expect(api.retention.save).not.toHaveBeenCalled()
    expect(within(dialog).queryByLabelText(/Type/)).toBeNull()
    const statusReads = api.import.status.mock.calls.length
    await user.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(api.retention.save).toHaveBeenCalledWith(90, undefined)
    expect(await screen.findByText(/Retention saved. Sync now/)).toBeTruthy()
    // main raises sourcesChangedSinceSync on a longer period, so the status is re-read
    expect(api.import.status.mock.calls.length).toBeGreaterThan(statusReads)
    await user.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(api.import.start).toHaveBeenCalled()
  })

  it('same direction does not save', async () => {
    const { user, api } = await openPage()
    api.retention.preview.mockResolvedValue({ ok: true, sessionsToDelete: 0, direction: 'same' })
    await pick(user, '30 days')
    await user.click(screen.getByRole('button', { name: 'Save retention' }))
    await screen.findByRole('button', { name: 'Save retention' })
    expect(api.retention.preview).toHaveBeenCalled()
    expect(api.retention.save).not.toHaveBeenCalled()
  })

  it('maps error codes to inline messages', async () => {
    const { user, api } = await openPage()
    api.retention.preview.mockResolvedValue({ ok: true, sessionsToDelete: 0, direction: 'shorter' })
    await pick(user, '30 days')
    const save = screen.getByRole('button', { name: 'Save retention' })
    api.retention.save.mockResolvedValueOnce({ ok: false, code: 'sync_running' })
    await user.click(save)
    expect((await screen.findByRole('alert')).textContent).toContain(
      'A sync started. Try again in a moment.'
    )
    api.retention.save.mockResolvedValueOnce({ ok: false, code: 'invalid_days' })
    await user.click(save)
    expect((await screen.findByRole('alert')).textContent).toContain('whole number of days')
    api.retention.save.mockRejectedValueOnce(new Error('x'))
    await user.click(save)
    expect((await screen.findByRole('alert')).textContent).toContain('could not be saved')
  })

  it('shows the revoked-consent note and still allows saving', async () => {
    const { user, api } = await openPage('revoked')
    expect(screen.getByText(/deletes immediately/)).toBeTruthy()
    api.retention.preview.mockResolvedValue({ ok: true, sessionsToDelete: 0, direction: 'shorter' })
    await pick(user, '30 days')
    await user.click(screen.getByRole('button', { name: 'Save retention' }))
    await screen.findByText('Current: 30 days')
    expect(api.retention.save).toHaveBeenCalled()
  })
})

describe('Data & privacy layout', () => {
  it('shows status first, the details always visible, and a Danger zone with Revoke and Delete', async () => {
    await openPage()
    const consent = screen.getByRole('region', { name: 'Consent' })
    expect(within(consent).getByText('Granted')).toBeTruthy()
    expect(consent.querySelector('details')).toBeNull()
    expect(within(consent).getByText('session titles')).toBeTruthy()
    expect(screen.queryByText(/for more information/)).toBeNull()
    expect(within(consent).queryByRole('button', { name: 'Revoke consent' })).toBeNull()
    const zone = screen.getByRole('region', { name: 'Danger zone' })
    expect(within(zone).getByRole('region', { name: 'Revoke consent' })).toBeTruthy()
    expect(within(zone).getByRole('region', { name: 'Delete database' })).toBeTruthy()
  })

  it('has no Revoke panel when consent is not granted, and offers Re-grant beside the status', async () => {
    await openPage('revoked')
    const zone = screen.getByRole('region', { name: 'Danger zone' })
    expect(within(zone).queryByRole('region', { name: 'Revoke consent' })).toBeNull()
    expect(within(zone).getByRole('region', { name: 'Delete database' })).toBeTruthy()
    expect(
      within(screen.getByRole('region', { name: 'Consent' })).getByRole('button', {
        name: 'Re-grant consent'
      })
    ).toBeTruthy()
  })
})
