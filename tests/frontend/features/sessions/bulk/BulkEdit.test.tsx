import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LeaveGuardProvider } from '@renderer/app/providers/LeaveGuard'
import { Sessions } from '@renderer/features/sessions'
import { useSessionsState } from '@renderer/features/sessions/useSessionsState'
import { installApi, sessionCard, sessionPage } from '../../../helpers/test-api'

let api: ReturnType<typeof installApi>
const CARDS = [
  sessionCard({ sessionId: 's1', title: 'One', tags: ['auth'] }),
  sessionCard({ sessionId: 's2', title: 'Two' }),
  sessionCard({ sessionId: 's3', title: 'Three' })
]
const page = (items = CARDS) => ({
  ok: true as const,
  data: sessionPage({ items, total: 13, pageCount: 2 })
})
beforeEach(() => {
  api = installApi('granted')
  api.sessions.list.mockResolvedValue(page())
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Harness({ refreshKey = 0 }: { refreshKey?: number }): React.JSX.Element {
  const store = useSessionsState()
  return (
    <LeaveGuardProvider>
      <main tabIndex={-1}>
        <Sessions store={store} refreshKey={refreshKey} enabled canSync onSync={() => undefined} />
      </main>
    </LeaveGuardProvider>
  )
}
const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement
const allBox = () => box('Select all on this page')
const dialog = () => screen.getByRole('dialog', { name: /^Edit labels for/ })

async function start(select: string[] = []) {
  const user = userEvent.setup()
  const view = render(<Harness />)
  await screen.findByRole('article', { name: 'One' })
  for (const s of select) await user.click(box(`Select ${s}`))
  return { user, view }
}
async function openDialog(select = ['One', 'Two']) {
  const r = await start(select)
  await r.user.click(screen.getByRole('button', { name: 'Edit labels…' }))
  await within(dialog()).findByRole('tab', { name: /^Tags/ })
  return r
}
async function stageTag(user: ReturnType<typeof userEvent.setup>, tag = 'fresh') {
  await user.type(within(dialog()).getByRole('combobox', { name: 'Add tags' }), `${tag}{Enter}`)
}

describe('selection', () => {
  it('ticks a card without opening it, and shows the bar with the filters still there', async () => {
    const { user } = await start()
    expect(screen.queryByRole('button', { name: 'Edit labels…' })).toBeNull()
    await user.click(box('Select One'))
    expect(api.sessions.get).not.toHaveBeenCalled()
    expect(screen.getByText('1 selected')).toBeTruthy()
    expect(allBox().indeterminate).toBe(true)
    expect(screen.getByRole('searchbox', { name: 'Search sessions' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Filter/ })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Clear selection' }))
    expect(box('Select One').checked).toBe(false)
  })

  it('selects and clears the whole page', async () => {
    const { user } = await start()
    await user.click(allBox())
    expect(screen.getByText('3 selected')).toBeTruthy()
    expect(allBox().indeterminate).toBe(false)
    await user.click(allBox())
    expect(box('Select Two').checked).toBe(false)
  })

  it('is cleared by a page change', async () => {
    const { user } = await start(['One'])
    await user.click(screen.getByRole('button', { name: /Older/ }))
    expect(box('Select One').checked).toBe(false)
  })

  it('is cleared by a search, and by a sort or filter', async () => {
    const { user } = await start(['One'])
    await user.type(screen.getByRole('searchbox'), 'x')
    await waitFor(() => expect(box('Select One').checked).toBe(false))
    await user.click(box('Select One'))
    await user.click(screen.getByRole('button', { name: /^Filter/ }))
    await user.click(screen.getByRole('button', { name: 'auth' }))
    expect(box('Select One').checked).toBe(false)
  })

  it('survives opening a session and Back', async () => {
    const { user } = await start(['One'])
    await user.click(screen.getByRole('button', { name: 'Two' }))
    await user.click(await screen.findByRole('button', { name: /Back to Sessions/ }))
    expect(box('Select One').checked).toBe(true)
  })

  it('after a sync, keeps only sessions still on the page', async () => {
    const { view } = await start(['One', 'Two'])
    api.sessions.list.mockResolvedValue(page(CARDS.slice(1)))
    view.rerender(<Harness refreshKey={1} />)
    await screen.findByText('1 selected')
    api.sessions.list.mockResolvedValue(page())
    view.rerender(<Harness refreshKey={2} />)
    await screen.findByRole('article', { name: 'One' })
    expect(box('Select One').checked).toBe(false)
  })
})

describe('bulk edit dialog', () => {
  it('only stages until the confirmation is accepted, then updates, clears and reports', async () => {
    api.sessions.bulkUpdate.mockResolvedValue({
      ok: true,
      data: { sessions: 2, created: [{ kind: 'tag', name: 'fresh' }], pruned: [] }
    })
    const { user } = await openDialog()
    const update = within(dialog()).getByRole('button', { name: 'Update' })
    expect(update).toHaveProperty('disabled', true)
    await stageTag(user)
    expect(dialog().textContent).toContain('1 field edited. Not saved yet.')
    await user.click(update)
    let confirm = screen.getByRole('dialog', { name: 'Update 2 sessions?' })
    expect(confirm.textContent).toContain('Add tag “fresh”')
    expect(confirm.textContent).toContain('New tag, created on Update')
    await user.click(within(confirm).getByRole('button', { name: 'Back' }))
    expect(api.sessions.bulkUpdate).not.toHaveBeenCalled()
    expect(dialog().textContent).toContain('1 field edited')

    const loads = api.sessions.list.mock.calls.length
    await user.click(update)
    confirm = screen.getByRole('dialog', { name: 'Update 2 sessions?' })
    await user.click(within(confirm).getByRole('button', { name: 'Update 2 sessions' }))
    expect(api.sessions.bulkUpdate).toHaveBeenCalledExactlyOnceWith({
      sessionIds: ['s1', 's2'],
      tags: { add: ['fresh'], remove: [] },
      taskTypes: { add: [], remove: [] },
      task: null,
      project: null
    })
    await screen.findByText('Updated 2 sessions')
    expect(screen.getByText('Created tag “fresh”.')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('2 selected')).toBeNull()
    await waitFor(() => expect(api.sessions.list.mock.calls.length).toBe(loads + 1))
  })

  it('starts on the first field once the names have loaded', async () => {
    await openDialog()
    expect(document.activeElement).toBe(within(dialog()).getByRole('tab', { name: /^Tags/ }))
  })

  it('offers only names on the selection to remove, and drops anything else typed', async () => {
    const { user } = await openDialog()
    const remove = within(dialog()).getByRole('combobox', { name: 'Remove tags' })
    await user.click(remove)
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'authon 1 of 2 selected'
    ])
    await user.type(remove, 'bugfix{Enter}')
    expect(within(dialog()).getByText('No changes yet')).toBeTruthy()
    await user.type(remove, 'AUTH{Enter}')
    expect(
      within(screen.getByRole('list', { name: 'Tags to remove' })).getByText('auth')
    ).toBeTruthy()
  })

  it('sets a task and a project, moves between fields with the arrow keys, and has no rating', async () => {
    api.sessions.bulkUpdate.mockResolvedValue({
      ok: true,
      data: { sessions: 2, created: [], pruned: [] }
    })
    const { user } = await openDialog()
    expect(screen.queryByRole('button', { name: /of 5/ })).toBeNull()
    const tab = (n: RegExp) => within(dialog()).getByRole('tab', { name: n })
    act(() => tab(/^Tags/).focus())
    await user.keyboard('{ArrowDown}{ArrowDown}')
    expect(document.activeElement).toBe(tab(/^Tasks/))
    await user.type(screen.getByRole('combobox', { name: 'Set task to' }), 'JIRA-9{Enter}')
    await user.click(tab(/^Projects/))
    await user.type(screen.getByRole('combobox', { name: 'Set project to' }), 'archive{Enter}')
    expect(dialog().textContent).toContain('2 fields edited')
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }))
    await user.click(screen.getByRole('button', { name: 'Update 2 sessions' }))
    expect(api.sessions.bulkUpdate.mock.calls[0]![0]).toMatchObject({
      task: 'JIRA-9',
      project: 'archive'
    })
  })

  it('Discard drops the staged changes and keeps the dialog open', async () => {
    const { user } = await openDialog()
    await stageTag(user)
    await user.click(within(dialog()).getByRole('button', { name: 'Discard' }))
    expect(within(dialog()).getByText('No changes yet')).toBeTruthy()
  })

  it.each([
    ['busy', /busy syncing/],
    ['not_found', /no longer stored/],
    ['too_many', /more than 50/]
  ])('keeps the staged changes when the update fails: %s', async (error, text) => {
    api.sessions.bulkUpdate.mockResolvedValue({ ok: false, error })
    const { user } = await openDialog()
    await stageTag(user)
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }))
    await user.click(screen.getByRole('button', { name: 'Update 2 sessions' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(text)
    expect(dialog().textContent).toContain('1 field edited')
    expect(screen.getByText('2 selected')).toBeTruthy()
  })

  it('closes at once with nothing staged', async () => {
    const { user } = await openDialog()
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByText('2 selected')).toBeTruthy()
  })

  it('Escape closes an open name list first, then asks before losing staged changes', async () => {
    const { user } = await openDialog()
    await stageTag(user)
    const input = within(dialog()).getByRole('combobox', { name: 'Add tags' })
    await user.type(input, 'b')
    expect(screen.getByRole('listbox')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Leave without updating?' })).toBeNull()
    await user.keyboard('{Escape}')
    const leave = screen.getByRole('dialog', { name: 'Leave without updating?' })
    expect(leave.textContent).toContain('You have staged changes that are not saved.')
    await user.click(within(leave).getByRole('button', { name: 'Keep editing' }))
    expect(dialog().textContent).toContain('1 field edited')
    await user.click(within(dialog()).getByRole('button', { name: 'Close' }))
    await user.click(screen.getByRole('button', { name: 'Discard and leave' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(api.sessions.bulkUpdate).not.toHaveBeenCalled()
  })

  it('tells main about staged changes, and a held-back close asks first', async () => {
    const { user } = await openDialog()
    await stageTag(user)
    expect(api.leaveGuard.setUnsaved).toHaveBeenLastCalledWith(true)
    act(() => api.leaveGuard.request('close'))
    await user.click(await screen.findByRole('button', { name: 'Discard and leave' }))
    expect(api.leaveGuard.confirm).toHaveBeenCalledOnce()
  })

  it('removes a filter on a name the edit removed as unused', async () => {
    api.sessions.bulkUpdate.mockResolvedValue({
      ok: true,
      data: { sessions: 1, created: [], pruned: [{ kind: 'tag', name: 'auth' }] }
    })
    const { user } = await start()
    await user.click(screen.getByRole('button', { name: /^Filter/ }))
    await user.click(screen.getByRole('button', { name: 'auth' }))
    await user.keyboard('{Escape}')
    await user.click(box('Select One'))
    await user.click(screen.getByRole('button', { name: 'Edit labels…' }))
    const remove = await within(dialog()).findByRole('combobox', { name: 'Remove tags' })
    await user.type(remove, 'auth{Enter}')
    await user.click(within(dialog()).getByRole('button', { name: 'Update' }))
    await user.click(screen.getByRole('button', { name: 'Update 1 session' }))
    await screen.findByText('Removed unused tag “auth”.')
    expect(screen.queryByRole('list', { name: 'Applied filters' })).toBeNull()
  })
})
