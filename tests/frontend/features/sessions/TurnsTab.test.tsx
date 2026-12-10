import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { CallSort, TurnFilters } from '@shared/ipc-contract'
import { NO_TURN_FILTERS } from '@shared/turn-filter'
import { TurnsTab } from '@renderer/features/sessions/detail/turns/TurnsTab'
import { NO_CALL_FILTERS, type TurnsView } from '@renderer/features/sessions/useSessionsState'
import {
  callPage,
  callRow,
  installApi,
  subagentEntry,
  toolEntry,
  turnContent,
  turnSummary,
  turnsPage
} from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function Harness({ initialFilters = NO_TURN_FILTERS }: { initialFilters?: TurnFilters }) {
  const [view, setView] = useState<TurnsView>('calls')
  const [turnFilters, setTurnFilters] = useState(initialFilters)
  const [sort, setSort] = useState<CallSort>({ by: 'time', dir: 'asc' })
  return (
    <TurnsTab
      sessionId="s1"
      refreshKey={0}
      turns={{
        view,
        onView: setView,
        filters: NO_CALL_FILTERS,
        onFilters: () => {},
        turnFilters,
        onTurnFilters: setTurnFilters,
        sort,
        onSort: setSort
      }}
    />
  )
}

const errored = () =>
  callRow({ toolUseId: 'tuE', tool: 'Edit', outcome: 'errored', turnId: 'u2', turnNumber: 2 })

describe('opening a call from the Calls view', () => {
  beforeEach(() => {
    api.sessions.calls.mockResolvedValue({ ok: true, data: callPage({ rows: [errored()] }) })
    api.transcript.turns.mockResolvedValue(
      turnsPage([
        turnSummary({ turnId: 'u1', number: 1, preview: 'first' }),
        turnSummary({ turnId: 'u2', number: 2, preview: 'second' })
      ])
    )
  })

  it('switches to Turns, clears the turn filters, opens the turn and outlines the call', async () => {
    api.transcript.turn.mockResolvedValue(
      turnContent([toolEntry({ callKey: 'tuE', tool: 'Edit', outcome: 'errored' })], 'u2')
    )
    const user = userEvent.setup()
    render(<Harness initialFilters={{ ...NO_TURN_FILTERS, errors: true }} />)
    await user.click(await screen.findByRole('row', { name: 'Open Edit call in turn #2' }))
    const call = await waitFor(() => {
      const el = document.querySelector('[data-call="tuE"]')
      if (!el) throw new Error('not drawn')
      return el
    })
    expect(screen.getByRole('radio', { name: 'Turns' }).getAttribute('aria-checked')).toBe('true')
    // The filters were reset, so the request has none.
    expect(api.transcript.turns.mock.calls.at(-1)![0]).not.toHaveProperty('filters')
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true')
    await waitFor(() => expect(call.className).toContain('outline-accent'))
  })

  it('opens from the keyboard with Enter', async () => {
    api.transcript.turn.mockResolvedValue(turnContent([toolEntry({ callKey: 'tuE' })], 'u2'))
    const user = userEvent.setup()
    render(<Harness />)
    const row = await screen.findByRole('row', { name: 'Open Edit call in turn #2' })
    row.focus()
    await user.keyboard('{Enter}')
    await waitFor(() => expect(document.querySelector('[data-call="tuE"]')).toBeTruthy())
  })

  it('opens the run of a subagent call', async () => {
    api.sessions.calls.mockResolvedValue({
      ok: true,
      data: callPage({
        rows: [callRow({ toolUseId: 'ag1', tool: 'Agent', turnId: 'u2', turnNumber: 2 })]
      })
    })
    api.transcript.turn.mockResolvedValue(turnContent([subagentEntry({ callKey: 'ag1' })], 'u2'))
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(await screen.findByRole('row', { name: 'Open Agent call in turn #2' }))
    await waitFor(() => expect(document.querySelector('[data-call="ag1"]')).toBeTruthy())
    expect(await screen.findByRole('button', { name: 'Hide entries (1)' })).toBeTruthy()
  })

  it('opens the stored row with its reason when the file is missing', async () => {
    api.transcript.turns.mockResolvedValue({
      ok: true,
      data: { status: 'missing', reason: 'file_missing' }
    })
    api.sessions.calls.mockResolvedValue({
      ok: true,
      data: callPage({
        rows: [callRow({ toolUseId: 'tuE', tool: 'Edit', turnId: 'u1', turnNumber: 1 })]
      })
    })
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(await screen.findByRole('row', { name: 'Open Edit call in turn #1' }))
    expect(await screen.findByText(/Message text is unavailable for this turn/)).toBeTruthy()
    expect(document.querySelector('[data-call]')).toBeNull()
  })
})
