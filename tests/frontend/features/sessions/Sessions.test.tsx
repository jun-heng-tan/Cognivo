import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SessionListQuery } from '@shared/ipc-contract'
import { Sessions } from '@renderer/features/sessions'
import { useSessionsState } from '@renderer/features/sessions/useSessionsState'
import { installApi, sessionCard, sessionDetail, sessionPage } from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** The app's <main> is focusable (tabIndex -1), as in AppShell: a card click must still open. */
function Harness(props: {
  onSync?: () => void
  onNoConsent?: () => void
  enabled?: boolean
}): React.JSX.Element {
  const store = useSessionsState()
  return (
    <main tabIndex={-1}>
      <Sessions
        store={store}
        refreshKey={0}
        enabled={props.enabled ?? true}
        canSync
        onSync={props.onSync ?? (() => undefined)}
        onNoConsent={props.onNoConsent}
      />
    </main>
  )
}

const lastQuery = (): SessionListQuery =>
  api.sessions.list.mock.calls.at(-1)?.[0] as SessionListQuery
const openFilters = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: /^Filter/ }))

describe('Sessions list', () => {
  it('shows each card with its stored figures and no conversation text', async () => {
    render(<Harness />)
    const card = await screen.findByRole('article', { name: 'Fix login redirect' })
    const c = within(card)
    expect(c.getByText('· payments-api')).toBeTruthy()
    expect(c.getByText('≈ $6.20')).toBeTruthy()
    // The mark capitalises the word with CSS.
    expect(c.getByText('estimated')).toBeTruthy()
    expect(card.textContent).toContain('2.6M tokens')
    expect(card.textContent).toContain('1 h 12 min')
    expect(card.textContent).toContain('2 errored tool calls')
    expect(c.getByRole('list', { name: 'Skills used' }).textContent).toBe('debuggingtesting')
    expect(c.getByText('fix/login-redirect').tagName).toBe('CODE')
    // The title is the one control: it opens the detail.
    expect(c.getAllByRole('button').map((b) => b.textContent)).toEqual(['Fix login redirect'])
    expect(screen.getByText(/Showing 1–1 of 1 session ·/)).toBeTruthy()
    expect(lastQuery()).toEqual({
      page: 1,
      sort: 'start',
      search: '',
      projects: [],
      models: [],
      taskTypes: [],
      tasks: [],
      tags: [],
      rating: null,
      from: null,
      to: null
    })
  })

  it('falls back to "Untitled session · date, time", caps skills at 3 and explains missing values', async () => {
    api.sessions.list.mockResolvedValue({
      ok: true,
      data: sessionPage({
        items: [
          sessionCard({
            title: null,
            skills: ['a', 'b', 'c', 'd', 'e'],
            cost: { value: null, label: 'estimated', reason: 'unpriced', uncostedMessages: 0 },
            totalTokens: { value: null, label: 'measured', reason: 'incomplete' },
            durationMs: { value: null, label: 'measured', reason: 'missing_times' },
            gitBranch: null
          }),
          sessionCard({
            sessionId: 's2',
            title: 'Partial',
            cost: { value: 1_000_000, label: 'estimated', uncostedMessages: 2 }
          })
        ]
      })
    })
    render(<Harness />)
    const card = await screen.findByRole('article', { name: /^Untitled session · / })
    expect(card.textContent).toContain('Not available (Unpriced model)')
    expect(card.textContent).toContain('Not available (Missing token counts)')
    expect(card.textContent).toContain('Not available (Start or end time not recorded)')
    expect(card.textContent).toContain('Main branch: not available')
    expect(card.textContent).not.toContain('$0')
    const skills = within(card).getByRole('list', { name: 'Skills used' })
    expect(within(skills).getAllByRole('listitem')).toHaveLength(4)
    expect(within(skills).getByLabelText('and 2 more').textContent).toBe('+2')
    const partial = screen.getByRole('article', { name: 'Partial' })
    expect(partial.textContent).toContain('partial: 2 unpriced responses left out')
  })

  it('pages with Newer and Older, disabled at the ends', async () => {
    api.sessions.list.mockImplementation((q: SessionListQuery) =>
      Promise.resolve({
        ok: true,
        data: sessionPage({ total: 23, page: q.page, pageCount: 3 })
      })
    )
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('Page 1 of 3 · 10 per page')
    expect(screen.getByRole('button', { name: '← Newer' }).hasAttribute('disabled')).toBe(true)
    await user.click(screen.getByRole('button', { name: 'Older →' }))
    await screen.findByText('Page 2 of 3 · 10 per page')
    expect(lastQuery().page).toBe(2)
    await user.click(screen.getByRole('button', { name: 'Older →' }))
    await screen.findByText('Page 3 of 3 · 10 per page')
    expect(screen.getByRole('button', { name: 'Older →' }).hasAttribute('disabled')).toBe(true)
  })

  it('goes back to page 1 when the sort or a filter changes, and shows them as removable chips', async () => {
    api.sessions.list.mockImplementation((q: SessionListQuery) =>
      Promise.resolve({ ok: true, data: sessionPage({ total: 23, page: q.page, pageCount: 3 }) })
    )
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(await screen.findByRole('button', { name: 'Older →' }))
    await screen.findByText('Page 2 of 3 · 10 per page')

    await openFilters(user)
    const panel = screen.getByRole('dialog', { name: 'Filters' })
    await user.click(within(panel).getByRole('radio', { name: 'Estimated cost' }))
    expect(lastQuery()).toMatchObject({ sort: 'cost', page: 1 })
    await user.click(within(panel).getByRole('button', { name: 'web' }))
    await user.click(within(panel).getByRole('button', { name: 'claude-opus-5-5' }))
    expect(lastQuery()).toMatchObject({
      projects: ['web'],
      models: ['claude-opus-5-5'],
      page: 1
    })
    expect(screen.getByRole('button', { name: /^Filter/ }).textContent).toContain('2')

    const applied = screen.getByRole('list', { name: 'Applied filters' })
    expect(applied.textContent).toContain('Estimated cost')
    await user.click(within(applied).getByRole('button', { name: 'Remove project web' }))
    expect(lastQuery().projects).toEqual([])
    await user.click(within(applied).getByRole('button', { name: 'Clear all' }))
    expect(lastQuery()).toMatchObject({ sort: 'start', models: [], projects: [] })
    expect(screen.queryByRole('list', { name: 'Applied filters' })).toBeNull()
  })

  it('searches after a pause in typing', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByRole('article')
    const calls = api.sessions.list.mock.calls.length
    await user.type(screen.getByRole('searchbox', { name: 'Search sessions' }), 'pay')
    await waitFor(() => expect(lastQuery().search).toBe('pay'))
    // One request for the whole word, not one per key.
    expect(api.sessions.list.mock.calls.length).toBe(calls + 1)
  })

  it('filters by typed From and To dates, and refuses a From after To', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByRole('article')
    await openFilters(user)
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-10-10' } })
    expect(lastQuery()).toMatchObject({ from: '2026-10-10', to: null })
    const before = api.sessions.list.mock.calls.length
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-01' } })
    expect(screen.getByText(/The From date is after the To date/)).toBeTruthy()
    expect(screen.getByLabelText('To').getAttribute('aria-invalid')).toBe('true')
    expect(api.sessions.list.mock.calls.length).toBe(before)
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-10-31' } })
    expect(lastQuery()).toMatchObject({ from: '2026-10-10', to: '2026-10-31' })
    expect(screen.getByRole('list', { name: 'Applied filters' }).textContent).toContain(
      'Oct 10, 2026 to Oct 31, 2026'
    )
  })

  it('closes the filter panel with Escape and returns focus to the button', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByRole('article')
    await openFilters(user)
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Filters' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Filter/ }))
  })

  it('invites a sync when there is no history', async () => {
    api.sessions.list.mockResolvedValue({
      ok: true,
      data: sessionPage({ items: [], total: 0 })
    })
    const onSync = vi.fn()
    const user = userEvent.setup()
    render(<Harness onSync={onSync} />)
    await screen.findByRole('heading', { name: 'No sessions yet' })
    await user.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(onSync).toHaveBeenCalled()
  })

  it('says when nothing matches, and clears search and filters', async () => {
    api.sessions.list.mockImplementation((q: SessionListQuery) =>
      Promise.resolve({
        ok: true,
        data: q.search ? sessionPage({ items: [], total: 0 }) : sessionPage()
      })
    )
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByRole('article')
    await user.type(screen.getByRole('searchbox', { name: 'Search sessions' }), 'zzz')
    await screen.findByRole('heading', { name: 'No sessions match these filters' })
    await user.click(screen.getByRole('button', { name: 'Clear search and filters' }))
    await screen.findByRole('article')
    expect(lastQuery().search).toBe('')
    expect(
      (screen.getByRole('searchbox', { name: 'Search sessions' }) as HTMLInputElement).value
    ).toBe('')
  })

  it('offers Try again when loading fails', async () => {
    api.sessions.list.mockRejectedValueOnce(new Error('boom'))
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText(/The sessions could not be loaded/)
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('article')
  })

  it('reports missing consent, and requests nothing until consent is granted', async () => {
    api.sessions.list.mockResolvedValue({ ok: false, error: 'no_consent' })
    const onNoConsent = vi.fn()
    const { unmount } = render(<Harness onNoConsent={onNoConsent} />)
    await waitFor(() => expect(onNoConsent).toHaveBeenCalled())
    expect(screen.getByText('Your sessions are hidden until consent is granted.')).toBeTruthy()
    unmount()
    api.sessions.list.mockClear()
    render(<Harness enabled={false} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Sessions' })).toBeTruthy()
    expect(api.sessions.list).not.toHaveBeenCalled()
  })
})

describe('opening a session', () => {
  it('shows the detail and Back restores the page, search and filters', async () => {
    const user = userEvent.setup()
    api.sessions.list.mockResolvedValue({
      ok: true,
      data: sessionPage({ total: 25, page: 1, pageCount: 3 })
    })
    render(<Harness />)
    await screen.findByRole('article', { name: 'Fix login redirect' })
    await user.type(screen.getByRole('searchbox', { name: 'Search sessions' }), 'login')
    await waitFor(() => expect(lastQuery().search).toBe('login'))
    await user.click(screen.getByRole('button', { name: 'Older →' }))
    await waitFor(() => expect(lastQuery().page).toBe(2))
    const before = lastQuery()

    await user.click(screen.getByRole('button', { name: 'Fix login redirect' }))
    expect(api.sessions.get).toHaveBeenCalledWith('s1')
    const heading = await screen.findByRole('heading', { level: 1, name: 'Fix login redirect' })
    await waitFor(() => expect(document.activeElement).toBe(heading))
    expect(screen.queryByRole('searchbox', { name: 'Search sessions' })).toBeNull()

    await user.click(screen.getByRole('button', { name: '← Back to Sessions' }))
    await screen.findByRole('heading', { level: 1, name: 'Sessions' })
    expect(screen.getByRole('searchbox', { name: 'Search sessions' })).toHaveProperty(
      'value',
      'login'
    )
    expect(lastQuery()).toEqual(before)
  })
})

it('reloads the list after an Update, so Back shows the new title', async () => {
  const user = userEvent.setup()
  api.sessions.update.mockResolvedValue({
    ok: true,
    data: sessionDetail({ labels: { ...sessionDetail().labels, rating: 4 } })
  })
  render(<Harness />)
  await user.click(await screen.findByRole('button', { name: 'Fix login redirect' }))
  await user.click(await screen.findByRole('button', { name: '4 of 5' }))
  const calls = api.sessions.list.mock.calls.length
  await user.click(screen.getByRole('button', { name: 'Update' }))
  await screen.findByText(/All changes saved at/)
  await user.click(screen.getByRole('button', { name: '← Back to Sessions' }))
  await waitFor(() => expect(api.sessions.list.mock.calls.length).toBeGreaterThan(calls))
})

describe('labels on the list', () => {
  it('shows the rating, task, task types and tags, and "Not rated" (never 0)', async () => {
    api.sessions.list.mockResolvedValue({
      ok: true,
      data: sessionPage({
        items: [
          sessionCard({ rating: 4, task: 'JIRA-1', taskTypes: ['Bug fix'], tags: ['auth'] }),
          sessionCard({ sessionId: 's2', title: 'Other' })
        ]
      })
    })
    render(<Harness />)
    const rated = await screen.findByRole('article', { name: 'Fix login redirect' })
    expect(rated.textContent).toContain('Rated 4 of 5')
    expect(rated.textContent).toContain('Task JIRA-1')
    const labels = within(rated).getByRole('list', { name: 'Task types and tags' })
    expect(
      within(labels)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(['Task type Bug fix', 'Tag #auth'])
    const other = screen.getByRole('article', { name: 'Other' })
    expect(other.textContent).toContain('Not rated')
    expect(other.textContent).not.toMatch(/Rated 0/)
    expect(within(other).queryByRole('list', { name: 'Task types and tags' })).toBeNull()
  })

  it('opens the detail when any part of the card is clicked, but not from a nested control', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const card = await screen.findByRole('article', { name: 'Fix login redirect' })
    await user.click(within(card).getByText('estimated'))
    expect(api.sessions.get).not.toHaveBeenCalled()
    await user.click(within(card).getByText('· payments-api'))
    expect(api.sessions.get).toHaveBeenCalledWith('s1')
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Fix login redirect' })
    ).toBeTruthy()
  })
})

describe('label filters', () => {
  it('sends task type, task and tag choices and shows removable chips', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByRole('article', { name: 'Fix login redirect' })
    await openFilters(user)
    const panel = screen.getByRole('dialog', { name: 'Filters' })
    await user.click(
      within(panel).getByRole('button', {
        name: 'Bug fix'
      })
    )
    await user.click(
      within(panel).getByRole('button', {
        name: 'JIRA-123'
      })
    )
    await user.click(
      within(panel).getByRole('button', {
        name: 'auth'
      })
    )
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({
        taskTypes: ['Bug fix'],
        tasks: ['JIRA-123'],
        tags: ['auth'],
        page: 1
      })
    )
    expect(screen.getByRole('button', { name: /^Filter/ }).textContent).toContain('3')
    const applied = screen.getByRole('list', { name: 'Applied filters' })
    await user.click(within(applied).getByRole('button', { name: 'Remove tag auth' }))
    await waitFor(() => expect(lastQuery().tags).toEqual([]))
  })

  it('sends a rating range, keeps it valid, and Not rated on its own', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByRole('article', { name: 'Fix login redirect' })
    await openFilters(user)
    const panel = screen.getByRole('dialog', { name: 'Filters' })
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Lowest' }), '4')
    await waitFor(() => expect(lastQuery().rating).toEqual({ min: 4, max: 5 }))
    await user.selectOptions(within(panel).getByRole('combobox', { name: 'Highest' }), '3')
    await waitFor(() => expect(lastQuery().rating).toEqual({ min: 3, max: 3 }))
    expect(screen.getByRole('list', { name: 'Applied filters' }).textContent).toContain('Rating3')
    await user.click(within(panel).getByRole('button', { name: 'Not rated' }))
    await waitFor(() => expect(lastQuery().rating).toBe('not_rated'))
    expect(within(panel).getByRole('combobox', { name: 'Lowest' })).toHaveProperty('disabled', true)
    await user.click(within(panel).getByRole('radio', { name: 'Rating' }))
    await waitFor(() => expect(lastQuery().sort).toBe('rating'))
  })
})
