import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SourceValidationCode } from '@shared/ipc-contract'
import { Shell } from '@renderer/app/Shell'
import { installApi, sourceInfo } from '../../../helpers/test-api'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

async function openPage(status: 'granted' | 'revoked' | 'not_granted' = 'granted') {
  const user = userEvent.setup()
  const api = installApi(status)
  render(<Shell />)
  await user.click(await screen.findByRole('button', { name: 'Sources & sync' }))
  return { user, api }
}

describe('Sources & sync page', () => {
  it('lists sources under Claude with status, files and last synced', async () => {
    const { api } = await openPage()
    api.sources.list.mockResolvedValue({
      ok: true,
      sources: [
        sourceInfo({ lastSyncedAt: new Date(Date.now() - 3 * 3600_000).toISOString() }),
        sourceInfo({ id: 's2', path: '/Volumes/W/.claude', status: 'not_found', sessionFiles: 0 }),
        sourceInfo({ id: 's3', path: '/new/.claude', status: 'no_history', sessionFiles: 0 })
      ]
    })
    cleanup()
    const user = userEvent.setup()
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Sources & sync' }))
    const table = await screen.findByRole('table', { name: 'Claude sources' })
    expect(within(table).getByText('/Users/me/.claude', { selector: 'code' })).toBeTruthy()
    expect(within(table).getByText('Found')).toBeTruthy()
    expect(within(table).getByText('Not found')).toBeTruthy()
    expect(within(table).getByText('No history yet')).toBeTruthy()
    expect(within(table).getByText('Not available')).toBeTruthy()
    expect(within(table).getByText('202')).toBeTruthy()
    expect(within(table).getAllByText('Never')).toHaveLength(2)
    expect(screen.getByRole('heading', { name: 'Claude' })).toBeTruthy()
    expect(screen.getByText(/other AI providers are planned/)).toBeTruthy()
  })

  it('shows the how-syncing-works text', async () => {
    await openPage()
    const panel = await screen.findByRole('region', { name: 'How syncing works' })
    expect(panel.textContent).toContain('automatically on every app start')
    expect(panel.textContent).toContain('no background sync and no pause switch')
  })

  it('shows an empty state pointing to Add source when there are none', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    api.sources.list.mockResolvedValue({ ok: true, sources: [] })
    render(<Shell />)
    await user.click(await screen.findByRole('button', { name: 'Sources & sync' }))
    expect(await screen.findByText(/No sources yet\. Add your Claude folder/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add source' }))
    expect(screen.getByRole('form', { name: 'Add source' })).toBeTruthy()
  })

  it('does not call sources:list without consent and shows the notice', async () => {
    const { api } = await openPage('revoked')
    expect(await screen.findAllByRole('button', { name: 'Re-grant consent' })).toBeTruthy()
    expect(api.sources.list).not.toHaveBeenCalled()
    expect(screen.queryByRole('table')).toBeNull()
  })

  describe('Sync now prompt', () => {
    const PROMPT = /Sync now to read your history/
    it('is shown when the flag is true and not running', async () => {
      const user = userEvent.setup()
      const api = installApi('granted')
      api.import.status.mockResolvedValue({
        state: 'done',
        progress: null,
        summary: null,
        error: null,
        lastSyncedAt: null,
        sourcesChangedSinceSync: true
      })
      render(<Shell />)
      await user.click(await screen.findByRole('button', { name: 'Sources & sync' }))
      expect(await screen.findByText(PROMPT)).toBeTruthy()
    })
    it('says no history was found when no source has session files', async () => {
      const user = userEvent.setup()
      const api = installApi('granted')
      api.sources.list.mockResolvedValue({
        ok: true,
        sources: [sourceInfo({ status: 'no_history', sessionFiles: 0 })]
      })
      api.import.status.mockResolvedValue({
        state: 'done',
        progress: null,
        summary: null,
        error: null,
        lastSyncedAt: null,
        sourcesChangedSinceSync: true
      })
      render(<Shell />)
      await user.click(await screen.findByRole('button', { name: 'Sources & sync' }))
      expect(await screen.findByText('No history found yet. Use Claude, then sync.')).toBeTruthy()
      expect(screen.queryByText(PROMPT)).toBeNull()
      expect(screen.getByTestId('sync-prompt-sync')).toBeTruthy()
    })
    it('is hidden when the flag is false', async () => {
      await openPage()
      await screen.findByRole('table')
      expect(screen.queryByText(PROMPT)).toBeNull()
    })
    it('is hidden while running', async () => {
      const user = userEvent.setup()
      const api = installApi('granted')
      api.import.status.mockResolvedValue({
        state: 'running',
        progress: null,
        summary: null,
        error: null,
        lastSyncedAt: null,
        sourcesChangedSinceSync: true
      })
      render(<Shell />)
      await user.click(await screen.findByRole('button', { name: 'Sources & sync' }))
      await screen.findByRole('table')
      expect(screen.queryByText(PROMPT)).toBeNull()
    })
  })

  describe('add', () => {
    async function openAdd() {
      const ctx = await openPage()
      await ctx.user.click(await screen.findByRole('button', { name: 'Add source' }))
      const input = screen.getByLabelText('Claude folder')
      return { ...ctx, input }
    }

    const blocked: Array<[SourceValidationCode, string]> = [
      ['duplicate', 'already one of your sources'],
      ['nested', 'one is inside the other'],
      ['empty', 'Enter a folder']
    ]
    for (const [code, text] of blocked) {
      it(`${code}: shows the message only after Add is chosen`, async () => {
        const { user, api, input } = await openAdd()
        api.sources.add.mockResolvedValue({ ok: false, code })
        await user.type(input, '/p')
        expect(screen.queryByText(new RegExp(text))).toBeNull()
        expect(api.sources.add).not.toHaveBeenCalled()
        await user.click(screen.getByRole('button', { name: 'Add' }))
        expect((await screen.findByRole('alert')).textContent).toMatch(new RegExp(text))
        expect(screen.getByRole('dialog', { name: 'Add source' })).toBeTruthy()
      })
    }

    it('shows the default path as the placeholder and checks nothing while typing', async () => {
      const { user, api, input } = await openAdd()
      await waitFor(() => expect((input as HTMLInputElement).placeholder).toBe('/Users/me/.claude'))
      await user.type(input, '/p')
      expect(api.sources.add).not.toHaveBeenCalled()
    })

    it('opens as a dialog from the Claude panel header and closes with Cancel or Escape', async () => {
      const { user } = await openAdd()
      const dialog = screen.getByRole('dialog', { name: 'Add source' })
      expect(within(dialog).getByRole('form', { name: 'Add source' })).toBeTruthy()
      const panel = screen.getByRole('region', { name: 'Claude' })
      expect(panel.contains(dialog)).toBe(false)
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(screen.queryByRole('dialog')).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Add source' }))
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('dialog')).toBeNull()
    })

    it('keeps Add disabled while the field is blank', async () => {
      const { input } = await openAdd()
      expect((input as HTMLInputElement).value).toBe('')
      expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true)
    })

    it('adds the path, refreshes, and never starts a sync', async () => {
      const { user, api, input } = await openAdd()
      await user.type(input, '/p')
      await user.click(screen.getByRole('button', { name: 'Add' }))
      expect(api.sources.add).toHaveBeenCalledWith('/p')
      await waitFor(() => expect(api.sources.list).toHaveBeenCalledTimes(3))
      expect(api.import.start).not.toHaveBeenCalled()
      expect(screen.queryByRole('dialog', { name: 'Add source' })).toBeNull()
    })

    it('Browse fills the field from the picker', async () => {
      const { user, api, input } = await openAdd()
      api.sources.browse.mockResolvedValue({ path: '/picked/.claude' })
      await user.click(screen.getByRole('button', { name: 'Browse…' }))
      await waitFor(() => expect((input as HTMLInputElement).value).toBe('/picked/.claude'))
    })
  })

  describe('remove', () => {
    it('asks first with the exact wording, then removes without syncing', async () => {
      const { user, api } = await openPage()
      await user.click(await screen.findByRole('button', { name: /^Remove/ }))
      const dialog = screen.getByRole('dialog', { name: 'Remove this source?' })
      expect(dialog.textContent).toContain(
        'Removing this source does not delete its stored data. Sessions already imported stay in Cognivo until you delete them or retention removes them.'
      )
      expect(api.sources.remove).not.toHaveBeenCalled()
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
      expect(api.sources.remove).not.toHaveBeenCalled()

      await user.click(screen.getByRole('button', { name: /^Remove/ }))
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove source' })
      )
      expect(api.sources.remove).toHaveBeenCalledWith('s1')
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
      expect(api.import.start).not.toHaveBeenCalled()
    })

    it('shows an inline error when removal fails', async () => {
      const { user, api } = await openPage()
      api.sources.remove.mockResolvedValue({ ok: false, code: 'invalid_input' })
      await user.click(await screen.findByRole('button', { name: /^Remove/ }))
      await user.click(
        within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove source' })
      )
      expect((await screen.findByRole('alert')).textContent).toContain('could not be removed')
    })
  })

  it('Sync now starts a sync', async () => {
    const { user, api } = await openPage()
    await screen.findByRole('table')
    await user.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(api.import.start).toHaveBeenCalledTimes(1)
  })
})
