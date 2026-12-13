import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConsentProvider } from '@renderer/app/providers/ConsentProvider'
import { Labels } from '@renderer/features/settings/labels'
import { installApi } from '../../../helpers/test-api'

let api: ReturnType<typeof installApi>
const onLabelChange = vi.fn()
beforeEach(() => {
  api = installApi('granted')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function open(tab?: string): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(
    <ConsentProvider>
      <Labels refreshKey={0} onLabelChange={onLabelChange} />
    </ConsentProvider>
  )
  await screen.findByRole('tab', { name: /Projects/ })
  if (tab) await user.click(screen.getByRole('tab', { name: new RegExp(`^${tab}`) }))
  return user
}
const row = (name: string): HTMLElement =>
  screen.getAllByRole('row').find((r) => within(r).queryByText(name, { exact: true }))!
const alertText = async (): Promise<string | null> => (await screen.findByRole('alert')).textContent

describe('Labels', () => {
  it('lists each kind with its counts, and marks a name no session uses', async () => {
    const user = await open()
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Projects2',
      'Task types1',
      'Tasks0',
      'Tags3'
    ])
    expect(row('payments-api').textContent).toContain('24')
    expect(row('archive').textContent).toContain('Unused')
    await user.click(screen.getByRole('tab', { name: /^Tasks/ }))
    expect(screen.getByText(/No tasks yet/)).toBeTruthy()
  })

  it('locks a project in use, with the reason, and not an unused one', async () => {
    await open()
    expect(screen.getByRole('button', { name: 'Delete payments-api' })).toHaveProperty(
      'disabled',
      true
    )
    expect(row('payments-api').textContent).toContain('In use. Move its sessions first.')
    expect(screen.getByRole('button', { name: 'Delete archive' })).toHaveProperty('disabled', false)
  })

  it('adds a name, confirms it and reloads', async () => {
    api.labels.add.mockResolvedValue({ ok: true, name: 'new one' })
    const user = await open('Tags')
    await user.type(screen.getByRole('textbox', { name: 'New tag' }), ' new   one {Enter}')
    expect(api.labels.add).toHaveBeenCalledWith({ kind: 'tag', name: 'new one' })
    await screen.findByText('Added tag “new one”')
    await waitFor(() => expect(api.labels.list).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('textbox', { name: 'New tag' })).toHaveProperty('value', '')
  })

  it('refuses an empty or existing name before asking main, and shows main’s refusal', async () => {
    const user = await open('Tags')
    const add = screen.getByRole('button', { name: 'Add tag' })
    await user.click(add)
    expect(await alertText()).toBe('Enter a name.')
    await user.type(screen.getByRole('textbox', { name: 'New tag' }), 'AUTH')
    await user.click(add)
    expect(await alertText()).toContain('“auth” already exists')
    expect(api.labels.add).not.toHaveBeenCalled()
    api.labels.add.mockResolvedValue({ ok: false, error: 'busy' })
    await user.clear(screen.getByRole('textbox', { name: 'New tag' }))
    await user.type(screen.getByRole('textbox', { name: 'New tag' }), 'fresh{Enter}')
    expect(await alertText()).toContain('busy')
    expect(screen.getByRole('textbox', { name: 'New tag' })).toHaveProperty('value', 'fresh')
  })

  it('renames in place, reports the change and returns focus to the row', async () => {
    api.labels.rename.mockImplementation(async () => {
      api.labels.list.mockResolvedValue({
        ok: true,
        data: { project: [], taskType: [], task: [], tag: [{ name: 'login', sessions: 1 }] }
      })
      return { ok: true, name: 'login', sessions: 1 }
    })
    const user = await open('Tags')
    await user.click(screen.getByRole('button', { name: 'Rename auth' }))
    await user.keyboard('login{Enter}')
    expect(api.labels.rename).toHaveBeenCalledWith({ kind: 'tag', from: 'auth', to: 'login' })
    await screen.findByText('Applied to 1 session.')
    expect(onLabelChange).toHaveBeenCalledWith('tag', 'auth', 'login')
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename login' }))
    )
  })

  it('refuses a rename into another name but allows a change of case; Escape cancels', async () => {
    api.labels.rename.mockResolvedValue({ ok: true, name: 'Auth', sessions: 1 })
    const user = await open('Tags')
    await user.click(screen.getByRole('button', { name: 'Rename auth' }))
    await user.keyboard('Bugfix{Enter}')
    expect(await alertText()).toContain('“bugfix” already exists')
    expect(api.labels.rename).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Rename auth' }))
    await user.click(screen.getByRole('button', { name: 'Rename auth' }))
    await user.keyboard('Auth{Enter}')
    expect(api.labels.rename).toHaveBeenCalledWith({ kind: 'tag', from: 'auth', to: 'Auth' })
  })

  it('asks before deleting, stating the count, and deletes only on confirm', async () => {
    api.labels.delete.mockResolvedValue({ ok: true, sessions: 12 })
    const user = await open('Tags')
    await user.click(screen.getByRole('button', { name: 'Delete bugfix' }))
    let dialog = screen.getByRole('dialog', { name: 'Delete tag “bugfix”?' })
    expect(dialog.textContent).toContain('removed from 12 sessions')
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(api.labels.delete).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Delete bugfix' }))
    dialog = screen.getByRole('dialog')
    await user.click(within(dialog).getByRole('button', { name: 'Delete tag' }))
    expect(api.labels.delete).toHaveBeenCalledWith({ kind: 'tag', name: 'bugfix', sessions: 12 })
    await screen.findByText('Removed from 12 sessions.')
    expect(onLabelChange).toHaveBeenCalledWith('tag', 'bugfix', null)
  })

  it('asks again with the real count when it changed', async () => {
    api.labels.delete.mockResolvedValueOnce({ ok: false, error: 'changed', sessions: 13 })
    api.labels.delete.mockResolvedValueOnce({ ok: true, sessions: 13 })
    const user = await open('Tags')
    await user.click(screen.getByRole('button', { name: 'Delete bugfix' }))
    await user.click(screen.getByRole('button', { name: 'Delete tag' }))
    await screen.findByText(/removed from 13 sessions/)
    expect(onLabelChange).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: 'Delete tag' }))
    expect(api.labels.delete).toHaveBeenLastCalledWith({
      kind: 'tag',
      name: 'bugfix',
      sessions: 13
    })
  })

  it('shows a failed delete and changes nothing', async () => {
    api.labels.delete.mockRejectedValue(new Error('boom'))
    const user = await open('Tags')
    await user.click(screen.getByRole('button', { name: 'Delete bugfix' }))
    await user.click(screen.getByRole('button', { name: 'Delete tag' }))
    expect(await alertText()).toContain('Nothing was changed')
    expect(row('bugfix')).toBeTruthy()
  })

  it('offers Try again when loading fails, and requests nothing without consent', async () => {
    api.labels.list.mockRejectedValueOnce(new Error('boom'))
    const user = userEvent.setup()
    render(
      <ConsentProvider>
        <Labels refreshKey={0} />
      </ConsentProvider>
    )
    await user.click(await screen.findByRole('button', { name: 'Try again' }))
    await screen.findByRole('tab', { name: /Projects/ })
    cleanup()
    api = installApi('revoked')
    render(
      <ConsentProvider>
        <Labels refreshKey={0} />
      </ConsentProvider>
    )
    await waitFor(() => expect(api.consent.get).toHaveBeenCalled())
    expect(api.labels.list).not.toHaveBeenCalled()
  })
})
