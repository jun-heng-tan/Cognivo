import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { DashboardSelection, ProjectListPage, ProjectRow } from '@shared/ipc-contract'
import { Projects, useProjectsState } from '@renderer/features/projects'
import {
  idleProjectRow,
  installApi,
  projectDetail,
  projectPage,
  projectRow
} from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const NOW = Date.parse('2026-10-31T15:00:00.000Z')

interface HarnessProps {
  range?: DashboardSelection
  refreshKey?: number
  enabled?: boolean
  onRangeChange?: (r: DashboardSelection) => void
  onRangeLoaded?: () => void
  onOpenSources?: () => void
  onNoConsent?: () => void
}

/** The app's <main> is focusable (tabIndex -1), as in AppShell. */
function Harness(props: HarnessProps): React.JSX.Element {
  const store = useProjectsState()
  return (
    <main tabIndex={-1}>
      <Projects
        store={store}
        range={props.range ?? { range: '30d' }}
        onRangeChange={props.onRangeChange ?? (() => undefined)}
        period={<span>period control</span>}
        refreshKey={props.refreshKey ?? 0}
        now={NOW}
        enabled={props.enabled ?? true}
        onRangeLoaded={props.onRangeLoaded ?? (() => undefined)}
        onOpenSources={props.onOpenSources ?? (() => undefined)}
        onOpenSessions={() => undefined}
        onOpenSession={() => undefined}
        onNoConsent={props.onNoConsent}
      />
    </main>
  )
}

function serve(page: ProjectListPage): void {
  api.projects.list.mockResolvedValue({ ok: true, data: page })
}

const ROWS: ProjectRow[] = [
  projectRow({
    name: 'web',
    cost: { microUsd: 3_000_000, label: 'estimated', unpricedCount: 0, incompleteCount: 0 },
    change: { value: -0.12, previousMicroUsd: 3_400_000 },
    tokens: 900_000,
    sessions: 2,
    activeDays: 2,
    lastActivity: '2026-10-31T12:00:00.000Z',
    rating: { avg: null, rated: 0, of: 2 }
  }),
  projectRow(),
  idleProjectRow({ name: 'archive', kind: 'unused' }),
  projectRow({
    name: 'Unknown',
    kind: 'unknown',
    cost: { microUsd: 500_000, label: 'estimated', unpricedCount: 0, incompleteCount: 0 },
    change: { value: null, previousMicroUsd: null, reason: 'no_previous' },
    tokens: 40_000,
    sessions: 1,
    activeDays: 1,
    rating: { avg: 3, rated: 1, of: 1 }
  })
]

const bodyRows = (): HTMLElement[] => screen.getAllByRole('row').slice(1)
const firstCells = (): string[] =>
  bodyRows().map((r) => within(r).getAllByRole('cell')[0].querySelector('b')?.textContent ?? '')
const rowOf = (name: string): HTMLElement =>
  bodyRows().find((r) => r.querySelector('b')?.textContent === name)!
const cell = (name: string, index: number): HTMLElement =>
  within(rowOf(name)).getAllByRole('cell')[index]

async function loaded(props: HarnessProps = {}): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup()
  render(<Harness {...props} />)
  await screen.findByRole('table')
  return user
}

describe('Projects list', () => {
  it('requests the shared range and reports the resolved span', async () => {
    const onRangeLoaded = vi.fn()
    await loaded({ range: { range: '7d' }, onRangeLoaded })
    expect(api.projects.list).toHaveBeenCalledWith({ selection: { range: '7d' } })
    expect(onRangeLoaded).toHaveBeenCalledWith(projectPage().range)
    expect(screen.getByRole('heading', { level: 1, name: 'Projects' })).toBeTruthy()
    expect(screen.getByText('period control')).toBeTruthy()
    // No Export button until CSV export is built.
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull()
  })

  it('requests nothing before consent and shows only the header', () => {
    render(<Harness enabled={false} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Projects' })).toBeTruthy()
    expect(api.projects.list).not.toHaveBeenCalled()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('sorts by cost, highest first, by default', async () => {
    serve(projectPage({ rows: ROWS }))
    await loaded()
    expect(firstCells()).toEqual(['payments-api', 'web', 'Unknown', 'archive'])
    expect(screen.getByRole('columnheader', { name: /Cost/ }).getAttribute('aria-sort')).toBe(
      'descending'
    )
  })

  it.each([
    ['Project', ['archive', 'payments-api', 'Unknown', 'web']],
    ['vs previous', ['web', 'payments-api', 'Unknown', 'archive']],
    ['Tokens', ['Unknown', 'web', 'payments-api', 'archive']],
    ['Sessions', ['Unknown', 'web', 'payments-api', 'archive']],
    ['Active days', ['Unknown', 'web', 'payments-api', 'archive']],
    ['Last activity', ['payments-api', 'Unknown', 'web', 'archive']],
    ['Avg rating', ['Unknown', 'payments-api', 'web', 'archive']]
  ])('sorts by %s both ways, missing values last', async (header, ascending) => {
    serve(projectPage({ rows: ROWS }))
    const user = await loaded()
    const button = screen.getByRole('button', { name: new RegExp(`^${header}`) })
    await user.click(button)
    expect(
      screen.getByRole('columnheader', { name: new RegExp(`^${header}`) }).getAttribute('aria-sort')
    ).toBe('ascending')
    expect(firstCells()).toEqual(ascending)
    await user.click(button)
    const descending = firstCells()
    if (header === 'Project') expect(descending).toEqual([...ascending].reverse())
    else expect(descending.at(-1)).toBe('archive')
    expect(
      screen.getByRole('columnheader', { name: new RegExp(`^${header}`) }).getAttribute('aria-sort')
    ).toBe('descending')
  })

  it('searches by name ignoring case, and says when nothing matches', async () => {
    serve(projectPage({ rows: ROWS }))
    const user = await loaded()
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'WE')
    expect(firstCells()).toEqual(['web'])
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'zz')
    expect(screen.getByRole('heading', { name: 'No project matches “WEzz”' })).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(firstCells()).toHaveLength(4)
  })

  it('labels Unknown and Unused projects', async () => {
    serve(projectPage({ rows: ROWS }))
    await loaded()
    const unknown = within(rowOf('Unknown')).getByText('Unknown folder')
    expect(unknown.getAttribute('title')).toBe('Sessions whose working folder was not recorded.')
    expect(within(rowOf('archive')).getByText('Unused').getAttribute('title')).toContain('Labels')
  })

  it('shows dashes, never zeros, for a project with no usage, and its last activity', async () => {
    serve(
      projectPage({
        rows: [idleProjectRow({ name: 'idle', lastActivity: '2026-10-28T15:00:00.000Z' })]
      })
    )
    await loaded()
    const row = rowOf('idle')
    for (const i of [1, 2, 3, 4, 5, 7]) {
      expect(within(row).getAllByRole('cell')[i].textContent).toBe('—No usage in this period')
    }
    expect(row.textContent).not.toMatch(/\$0|(^|\D)0(\D|$)/)
    const last = within(row).getByText('3 days ago')
    expect(last.getAttribute('title')).toBeTruthy()
  })

  it('marks a partial cost with its reason, and shows a missing cost with its reason', async () => {
    serve(
      projectPage({
        rows: [
          projectRow({
            name: 'legacy',
            cost: {
              microUsd: 4_000_000,
              label: 'estimated',
              reason: 'unpriced',
              unpricedCount: 3,
              incompleteCount: 0
            },
            change: { value: null, previousMicroUsd: 2_000_000, reason: 'partial' }
          }),
          projectRow({
            name: 'unpriced',
            cost: {
              microUsd: null,
              label: 'estimated',
              reason: 'unpriced',
              unpricedCount: 2,
              incompleteCount: 0
            },
            change: { value: null, previousMicroUsd: null, reason: 'partial' },
            tokens: null
          })
        ]
      })
    )
    await loaded()
    const partial = within(cell('legacy', 1)).getByText('partial')
    expect(partial.textContent).toBe('partial')
    const tip = document.getElementById(partial.getAttribute('aria-describedby')!)!
    expect(tip.textContent).toBe(
      'Partial cost: 3 responses use a model with no price and are left out. The real cost is higher.'
    )
    expect(cell('legacy', 1).textContent).toContain('$4.00')
    expect(cell('unpriced', 1).textContent).toContain('Not available')
    expect(cell('unpriced', 1).textContent).toContain('Unpriced model')
    expect(cell('unpriced', 3).textContent).toContain('Not available')
  })

  it('shows the change with an arrow and the previous cost, or why it is hidden', async () => {
    serve(
      projectPage({
        rows: [
          projectRow({ name: 'up' }),
          projectRow({ name: 'down', change: { value: -0.12, previousMicroUsd: 3_400_000 } }),
          projectRow({
            name: 'all',
            change: { value: null, previousMicroUsd: null, reason: 'all_time' }
          }),
          projectRow({
            name: 'new',
            change: { value: null, previousMicroUsd: null, reason: 'no_previous' }
          }),
          projectRow({
            name: 'part',
            change: { value: null, previousMicroUsd: 1_000_000, reason: 'partial' }
          })
        ]
      })
    )
    await loaded()
    const tipOf = (name: string): string => {
      const trigger = cell(name, 2).querySelector('[aria-describedby]')!
      return document.getElementById(trigger.getAttribute('aria-describedby')!)!.textContent!
    }
    expect(cell('up', 2).textContent).toContain('▲ 23%')
    expect(tipOf('up')).toBe('Previous period: $10.03')
    expect(cell('down', 2).textContent).toContain('▼ 12%')
    expect(tipOf('all')).toBe('No earlier period to compare with All history.')
    expect(tipOf('new')).toBe('The previous period has no cost to compare with.')
    expect(tipOf('part')).toMatch(/^Not compared, because a cost/)
  })

  it('shows the average rating with "n of m rated", and when none is rated', async () => {
    serve(projectPage({ rows: ROWS }))
    await loaded()
    const rating = within(cell('payments-api', 7))
      .getByText('4.2 / 5')
      .closest('[aria-describedby]')!
    expect(document.getElementById(rating.getAttribute('aria-describedby')!)!.textContent).toBe(
      '3 of 5 sessions rated'
    )
    const none = cell('web', 7).querySelector('[aria-describedby]')!
    expect(document.getElementById(none.getAttribute('aria-describedby')!)!.textContent).toBe(
      'None of the 2 sessions is rated'
    )
  })
})

describe('Projects empty and error states', () => {
  it('points to Sources & sync when there are no sessions at all', async () => {
    serve(projectPage({ hasSessions: false, rows: [] }))
    const onOpenSources = vi.fn()
    const user = userEvent.setup()
    render(<Harness onOpenSources={onOpenSources} />)
    await screen.findByRole('heading', { name: 'No sessions yet' })
    await user.click(screen.getByRole('button', { name: 'Open Sources & sync' }))
    expect(onOpenSources).toHaveBeenCalled()
  })

  it('offers to widen the range when no project has usage in it', async () => {
    serve(
      projectPage({
        rows: [idleProjectRow({ name: 'idle', lastActivity: '2026-09-01T00:00:00.000Z' })]
      })
    )
    const onRangeChange = vi.fn()
    const user = await loaded({ onRangeChange })
    expect(screen.getByText('No usage in this period.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Widen to All history' }))
    expect(onRangeChange).toHaveBeenCalledWith({ range: 'all' })
  })

  it('has no widen button when the range is already All history', async () => {
    serve(projectPage({ rows: [idleProjectRow({ name: 'idle' })] }))
    await loaded({ range: { range: 'all' } })
    expect(screen.getByText('No usage recorded yet.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Widen to All history' })).toBeNull()
  })

  it('reports missing consent', async () => {
    api.projects.list.mockResolvedValue({ ok: false, error: 'no_consent' })
    const onNoConsent = vi.fn()
    render(<Harness onNoConsent={onNoConsent} />)
    await screen.findByText('Your projects are hidden until consent is granted.')
    expect(onNoConsent).toHaveBeenCalled()
  })

  it('offers Try again after a failure', async () => {
    api.projects.list.mockRejectedValueOnce(new Error('boom'))
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('The projects could not be loaded. Choose Try again.')
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('table')
    expect(api.projects.list).toHaveBeenCalledTimes(2)
  })
})

describe('Projects refresh and detail', () => {
  it('refetches after a sync and keeps the rows while loading', async () => {
    const { rerender } = render(<Harness refreshKey={0} />)
    await screen.findByRole('table')
    let resolve: (v: unknown) => void = () => undefined
    api.projects.list.mockReturnValueOnce(new Promise((r) => (resolve = r)))
    rerender(<Harness refreshKey={1} />)
    expect(api.projects.list).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('table')).toBeTruthy()
    resolve({ ok: true, data: projectPage({ rows: [projectRow({ name: 'fresh' })] }) })
    await waitFor(() => expect(firstCells()).toEqual(['fresh']))
  })

  it('opens a project by click or Enter, and Back keeps sort and search', async () => {
    serve(projectPage({ rows: ROWS }))
    api.projects.detail.mockResolvedValue({ ok: true, data: projectDetail({ name: 'web' }) })
    const user = await loaded()
    await user.click(screen.getByRole('button', { name: /^Tokens/ }))
    await user.type(screen.getByRole('searchbox', { name: 'Search projects' }), 'e')
    await user.click(within(rowOf('web')).getAllByRole('cell')[4])
    const h1 = screen.getByRole('heading', { level: 1, name: 'web' })
    expect(document.activeElement).toBe(h1)
    expect(api.projects.detail).toHaveBeenCalledWith({
      selection: { range: '30d' },
      project: 'web'
    })
    expect(await screen.findByRole('tablist', { name: 'Project views' })).toBeTruthy()

    await user.click(screen.getByRole('button', { name: '← Back to Projects' }))
    await screen.findByRole('table')
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Projects' }))
    expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('e')
    expect(screen.getByRole('columnheader', { name: /^Tokens/ }).getAttribute('aria-sort')).toBe(
      'ascending'
    )

    rowOf('payments-api').focus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('heading', { level: 1, name: 'payments-api' })).toBeTruthy()
  })
})
