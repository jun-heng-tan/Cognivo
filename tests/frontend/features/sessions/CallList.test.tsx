import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { CallSort } from '@shared/ipc-contract'
import { CallList } from '@renderer/features/sessions/detail/turns/CallList'
import { NO_CALL_FILTERS, type CallFilters } from '@renderer/features/sessions/useSessionsState'
import { callPage, callRow, installApi } from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Harness({ initial = NO_CALL_FILTERS }: { initial?: CallFilters }): React.JSX.Element {
  const [filters, setFilters] = useState(initial)
  const [sort, setSort] = useState<CallSort>({ by: 'time', dir: 'asc' })
  return (
    <CallList
      sessionId="s1"
      refreshKey={0}
      filters={filters}
      onFilters={setFilters}
      sort={sort}
      onSort={setSort}
    />
  )
}
const lastQuery = () => api.sessions.calls.mock.calls.at(-1)![0]
const chip = (name: string) => screen.getByRole('button', { name })

describe('CallList', () => {
  it('lists the calls with outcome words, the shared note and the call count', async () => {
    render(<Harness />)
    const table = await screen.findByRole('table', { name: 'Tool calls' })
    expect(await within(table).findByText('✕ Errored')).toBeTruthy()
    expect(within(table).getByText('✓ Succeeded')).toBeTruthy()
    expect(within(table).getByText('shared by 2 calls')).toBeTruthy()
    expect(screen.getByText('2 calls')).toBeTruthy()
    expect(screen.queryByText(/Made by/)).toBeNull()
  })

  it('shows MCP calls as server · tool, and an Agent call with its run figures', async () => {
    api.sessions.calls.mockResolvedValue({
      ok: true,
      data: callPage({
        rows: [
          callRow({ tool: 'mcp__docs__read', mcpServer: 'docs' }),
          callRow({
            toolUseId: 'tu9',
            tool: 'Agent',
            where: { kind: 'subagent', agentId: 'a', agentType: 'Explore' },
            run: {
              agentId: 'a',
              agentType: 'Explore',
              cost: { value: 530_000, label: 'estimated' },
              tokens: { value: 90_000, label: 'measured' },
              toolCalls: 9,
              errored: { value: 1, label: 'measured' }
            }
          })
        ]
      })
    })
    render(<Harness />)
    expect(await screen.findByText('docs · read')).toBeTruthy()
    expect(screen.getByText('Subagent · Explore')).toBeTruthy()
    expect(screen.getByText('run ≈ $0.5300 · 90k tokens · 9 calls · 1 error')).toBeTruthy()
  })

  it('shows an unpriced response as not available with its reason, never $0', async () => {
    api.sessions.calls.mockResolvedValue({
      ok: true,
      data: callPage({
        rows: [callRow({ responseCost: { value: null, label: 'estimated', reason: 'unpriced' } })]
      })
    })
    render(<Harness />)
    expect(await screen.findByText('not available · unpriced model')).toBeTruthy()
    expect(screen.queryByText(/\$0/)).toBeNull()
  })

  it('filters with the chips, and All clears every filter', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('2 calls')
    expect(chip('All').getAttribute('aria-pressed')).toBe('true')

    await user.click(chip('Errors'))
    await waitFor(() => expect(lastQuery()).toMatchObject({ errors: true }))
    expect(chip('All').getAttribute('aria-pressed')).toBe('false')
    await user.click(chip('Subagents'))
    await user.click(chip('Rejected'))
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({ errors: true, subagents: true, rejected: true })
    )

    await user.click(chip('All'))
    await waitFor(() =>
      expect(lastQuery()).toMatchObject({
        errors: false,
        subagents: false,
        rejected: false,
        tools: []
      })
    )
    expect(chip('All').getAttribute('aria-pressed')).toBe('true')
  })

  it('picks tools from a popover with counts; Esc closes it and returns focus to the chip', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('2 calls')
    await user.click(chip('Tool ▾'))
    const dialog = screen.getByRole('dialog', { name: 'Tools' })
    expect(within(dialog).getByRole('checkbox', { name: /Edit/ })).toBeTruthy()
    expect(within(dialog).getAllByText('1')).toHaveLength(2)
    await user.click(within(dialog).getByRole('checkbox', { name: /Edit/ }))
    await user.click(within(dialog).getByRole('checkbox', { name: /Bash/ }))
    await waitFor(() => expect(lastQuery().tools).toEqual(['Edit', 'Bash']))
    expect(chip('Tool (2) ▾')).toBeTruthy()
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Tools' })).toBeNull()
    expect(document.activeElement).toBe(chip('Tool (2) ▾'))
  })

  it('closes the picker on an outside click', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('2 calls')
    await user.click(chip('Tool ▾'))
    await user.click(document.body)
    expect(screen.queryByRole('dialog', { name: 'Tools' })).toBeNull()
  })

  it('says "Showing N of M calls" and the response summary when filtered', async () => {
    api.sessions.calls.mockResolvedValue({
      ok: true,
      data: callPage({
        rows: [callRow()],
        total: 5,
        responses: { count: 1, cost: { value: 480_000, label: 'estimated' }, unpriced: 2 }
      })
    })
    render(<Harness initial={{ ...NO_CALL_FILTERS, errors: true }} />)
    expect(await screen.findByText('Showing 1 of 5 calls')).toBeTruthy()
    expect(
      screen.getByText(
        'Made by 1 response costing ≈ $0.4800, each response counted once · 2 unpriced left out'
      )
    ).toBeTruthy()
  })

  it('toggles aria-sort on the sortable headers; the first click on cost sorts the dearest first', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('2 calls')
    const header = (name: string) => screen.getByRole('columnheader', { name: new RegExp(name) })
    expect(header('Time').getAttribute('aria-sort')).toBe('ascending')
    expect(header('Response cost').getAttribute('aria-sort')).toBe('none')

    await user.click(within(header('Response cost')).getByRole('button'))
    expect(header('Response cost').getAttribute('aria-sort')).toBe('descending')
    expect(header('Time').getAttribute('aria-sort')).toBe('none')
    await waitFor(() => expect(lastQuery().sort).toEqual({ by: 'cost', dir: 'desc' }))

    await user.click(within(header('Response cost')).getByRole('button'))
    expect(header('Response cost').getAttribute('aria-sort')).toBe('ascending')
  })

  it('shows the empty state when no call matches', async () => {
    api.sessions.calls.mockResolvedValue({
      ok: true,
      data: callPage({ rows: [], total: 3 })
    })
    render(<Harness initial={{ ...NO_CALL_FILTERS, rejected: true }} />)
    expect(await screen.findByText('No calls match these filters.')).toBeTruthy()
    expect(screen.getByText('Showing 0 of 3 calls')).toBeTruthy()
  })

  it('shows a problem banner when the calls cannot be loaded', async () => {
    api.sessions.calls.mockResolvedValue({ ok: false, error: 'not_found' })
    render(<Harness />)
    expect(await screen.findByText(/The calls could not be loaded/)).toBeTruthy()
  })
})
