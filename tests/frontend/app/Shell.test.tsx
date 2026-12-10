import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { installApi } from '../helpers/test-api'
import { Shell } from '@renderer/app/Shell'

beforeEach(() => {
  localStorage.clear()
  installApi('granted')
})
afterEach(cleanup)

const navButton = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('Shell navigation', () => {
  it('shows the Overview by default', async () => {
    render(<Shell />)
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
    await screen.findAllByRole('radio')
    expect(navButton('Overview').getAttribute('aria-current')).toBe('page')
    expect(screen.getAllByRole('radio')).toHaveLength(4)
  })

  it('lists Overview and Sessions beside the settings pages', () => {
    render(<Shell />)
    const labels = screen.getAllByRole('button').map((b) => b.textContent)
    for (const l of [
      'Overview',
      'Sessions',
      'Labels',
      'Data & privacy',
      'Sources & sync',
      'Diagnostics'
    ]) {
      expect(labels).toContain(l)
    }
    expect(screen.queryByRole('button', { name: 'Projects' })).toBeNull()
  })

  it('opens Sessions and keeps its filters when leaving and coming back', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    render(<Shell />)
    await user.click(navButton('Sessions'))
    expect(screen.getByRole('heading', { level: 1, name: 'Sessions' })).toBeTruthy()
    expect(navButton('Sessions').getAttribute('aria-current')).toBe('page')
    await screen.findByRole('article', { name: 'Fix login redirect' })
    await user.click(screen.getByRole('button', { name: /^Filter/ }))
    await user.click(screen.getByRole('button', { name: 'web' }))
    await user.click(screen.getByRole('radio', { name: 'Total tokens' }))

    await user.click(navButton('Overview'))
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
    await user.click(navButton('Sessions'))
    const applied = await screen.findByRole('list', { name: 'Applied filters' })
    expect(applied.textContent).toContain('web')
    expect(applied.textContent).toContain('Total tokens')
    expect(api.sessions.list.mock.calls.at(-1)?.[0]).toMatchObject({
      projects: ['web'],
      sort: 'tokens'
    })
  })

  it('switches routes and moves aria-current, by keyboard too', async () => {
    const user = userEvent.setup()
    render(<Shell />)
    await user.click(navButton('Data & privacy'))
    expect(screen.getByRole('heading', { level: 1, name: 'Data & privacy' })).toBeTruthy()
    expect(navButton('Data & privacy').getAttribute('aria-current')).toBe('page')
    expect(navButton('Overview').getAttribute('aria-current')).toBeNull()

    navButton('Sources & sync').focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('heading', { level: 1, name: 'Sources & sync' })).toBeTruthy()
    expect(navButton('Sources & sync').getAttribute('aria-current')).toBe('page')

    await user.click(navButton('Diagnostics'))
    expect(screen.getByRole('heading', { level: 1, name: 'Diagnostics' })).toBeTruthy()

    await user.click(navButton('Overview'))
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
  })

  it('moves focus to the new page heading after navigating, with one h1 per page', async () => {
    const user = userEvent.setup()
    render(<Shell />)
    await user.click(navButton('Diagnostics'))
    const h1 = screen.getByRole('heading', { level: 1, name: 'Diagnostics' })
    expect(document.activeElement).toBe(h1)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })
})

describe('leaving a session with unsaved edits', () => {
  async function openAndEdit() {
    const user = userEvent.setup()
    const api = installApi('granted')
    render(<Shell />)
    await user.click(navButton('Sessions'))
    await user.click(await screen.findByRole('button', { name: 'Fix login redirect' }))
    await screen.findByRole('tabpanel', { name: 'Overview' })
    await user.click(screen.getByRole('button', { name: '4 of 5' }))
    await waitFor(() => expect(api.leaveGuard.setUnsaved).toHaveBeenLastCalledWith(true))
    return { user, api }
  }

  it('blocks sidebar navigation until Discard and leave, and Keep editing stays', async () => {
    const { user } = await openAndEdit()
    await user.click(navButton('Overview'))
    const dialog = screen.getByRole('dialog', { name: 'Leave without updating?' })
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByRole('tabpanel', { name: 'Overview' })).toBeTruthy()
    expect(screen.getByText('1 field edited')).toBeTruthy()

    await user.click(navButton('Overview'))
    await user.click(screen.getByRole('button', { name: 'Discard and leave' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
  })

  it('the sidebar Sessions item returns to the list, after asking', async () => {
    const { user } = await openAndEdit()
    await user.click(navButton('Sessions'))
    await user.click(screen.getByRole('button', { name: 'Discard and leave' }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Sessions' })).toBeTruthy()
  })

  it('asks when main holds back a window close, and lets main finish it on Discard and leave', async () => {
    const { user, api } = await openAndEdit()
    act(() => api.leaveGuard.request('close'))
    await user.click(
      within(screen.getByRole('dialog', { name: 'Leave without updating?' })).getByRole('button', {
        name: 'Discard and leave'
      })
    )
    expect(api.leaveGuard.confirm).toHaveBeenCalledOnce()
    await waitFor(() => expect(api.leaveGuard.setUnsaved).toHaveBeenLastCalledWith(false))
  })

  it('reports no unsaved edits after Back', async () => {
    const user = userEvent.setup()
    const api = installApi('granted')
    render(<Shell />)
    await user.click(navButton('Sessions'))
    await user.click(await screen.findByRole('button', { name: 'Fix login redirect' }))
    await user.click(await screen.findByRole('button', { name: '← Back to Sessions' }))
    await screen.findByRole('heading', { level: 1, name: 'Sessions' })
    expect(api.leaveGuard.setUnsaved).toHaveBeenLastCalledWith(false)
  })
})
