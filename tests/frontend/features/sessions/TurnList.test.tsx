import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { TurnFigureRow, TurnFilters } from '@shared/ipc-contract'
import { NO_TURN_FILTERS } from '@shared/turn-filter'
import { TurnList } from '@renderer/features/sessions/detail/turns/TurnList'
import {
  findResult,
  installApi,
  subagentEntry,
  toolEntry,
  turnContent,
  turnFigures,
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

function Harness({
  sessionId = 's1',
  initial = NO_TURN_FILTERS
}: {
  sessionId?: string
  initial?: TurnFilters
}): React.JSX.Element {
  const [filters, setFilters] = useState(initial)
  return <TurnList sessionId={sessionId} refreshKey={0} filters={filters} onFilters={setFilters} />
}
const lastQuery = () => api.transcript.turns.mock.calls.at(-1)![0]
const chip = (name: string) => screen.getByRole('button', { name })
const figures = (extra: Partial<TurnFigureRow> = {}): TurnFigureRow => ({
  ...turnFigures().rows[0],
  ...extra
})

describe('TurnList with the file present', () => {
  it('shows number, preview, time and duration, tokens, cost with Estimated, calls and the errored list', async () => {
    api.transcript.turns.mockResolvedValue(
      turnsPage([
        turnSummary({
          figures: figures({
            erroredCalls: 5,
            erroredTools: ['Read', 'Bash', 'Edit', 'Write'],
            skills: ['graphify'],
            hasCompaction: true,
            subagentRuns: [{ agentId: 'a', agentType: 'Explore' }]
          })
        })
      ])
    )
    render(<Harness />)
    const list = await screen.findByRole('list', { name: 'Turns' })
    const text = list.textContent ?? ''
    expect(text).toContain('#1')
    expect(text).toContain('Fix the login redirect')
    expect(text).toContain('2 min')
    expect(text).toContain('120k tokens')
    expect(text).toContain('≈ $0.6000')
    expect(within(list).getByText('estimated')).toBeTruthy()
    expect(text).toContain('2 tool calls')
    expect(text).toContain('✕ 5 errored · Read, Bash, Edit +1 · ≈ $0.4800')
    expect(text).toContain('graphify')
    expect(text).toContain('⟲ Compaction')
    expect(text).toContain('⑂ Subagent')
    expect(api.transcript.turns).toHaveBeenCalledWith({ sessionId: 's1', offset: 0, limit: 100 })
  })

  it('draws the Session start group dashed, with a bullet and its entries before the first prompt', async () => {
    api.transcript.turns.mockResolvedValue(
      turnsPage([
        turnSummary({ turnId: null, number: null, preview: '', entries: 2, figures: null })
      ])
    )
    render(<Harness />)
    const row = (await screen.findByText('Session start')).closest('article')!
    expect(row.className).toContain('border-dashed')
    expect(row.textContent).toContain('•')
    expect(row.textContent).toContain('2 entries before your first prompt')
    // No figures here means nothing landed before the first prompt, not a missing sync.
    expect(row.textContent).not.toContain('Figures arrive after the next sync.')
  })

  it('says figures arrive after the next sync when a turn has none', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary({ figures: null })]))
    render(<Harness />)
    expect(await screen.findByText('Figures arrive after the next sync.')).toBeTruthy()
  })

  it('shows an errored turn with the word, not only the red rule', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary()]))
    render(<Harness />)
    const word = await screen.findByText(/1 errored/)
    expect(word.closest('article')!.className).toContain('border-l-bad')
  })

  it('expands a row to the turn read from Claude’s file, and toggles aria-expanded', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary()]))
    api.transcript.turn.mockResolvedValue(
      turnContent([{ kind: 'prompt', text: 'Fix the login redirect' }, toolEntry()])
    )
    const user = userEvent.setup()
    render(<Harness />)
    const head = await screen.findByRole('button', { name: /Fix the login redirect/ })
    expect(head.getAttribute('aria-expanded')).toBe('false')
    await user.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('true')
    const body = document.getElementById(head.getAttribute('aria-controls')!)!
    expect(await within(body).findByText('npm test')).toBeTruthy()
    expect(within(body).getByText('You')).toBeTruthy()
    expect(api.transcript.turn).toHaveBeenCalledWith({ sessionId: 's1', turnId: 'u1' })
    await user.click(head)
    expect(head.getAttribute('aria-expanded')).toBe('false')
    // Opening it again reads from memory, not from main.
    await user.click(head)
    expect(await screen.findByText('npm test')).toBeTruthy()
    expect(api.transcript.turn).toHaveBeenCalledTimes(1)
  })

  it('sends filters to main, shows "Showing N of M", and All clears them', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary()], { total: 5, matched: 1 }))
    const user = userEvent.setup()
    render(<Harness />)
    expect(await screen.findByText('5 turns')).toBeTruthy()
    await user.click(chip('Errors'))
    await waitFor(() => expect(lastQuery().filters).toEqual({ ...NO_TURN_FILTERS, errors: true }))
    expect(await screen.findByText('Showing 1 of 5 turns')).toBeTruthy()
    expect(chip('Errors').getAttribute('aria-pressed')).toBe('true')
    expect(chip('All').getAttribute('aria-pressed')).toBe('false')
    await user.click(chip('All'))
    await waitFor(() => expect(lastQuery().filters).toBeUndefined())
    expect(chip('All').getAttribute('aria-pressed')).toBe('true')
  })

  it('picks tools, or any tool call, from the Tool calls chip', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary()]))
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByRole('list', { name: 'Turns' })
    await user.click(chip('Tool calls ▾'))
    const dialog = screen.getByRole('dialog', { name: 'Tools' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Any tool call' }))
    await waitFor(() =>
      expect(lastQuery().filters).toEqual({ ...NO_TURN_FILTERS, toolCalls: true })
    )
    await user.click(within(dialog).getByRole('checkbox', { name: /Bash/ }))
    await waitFor(() => expect(lastQuery().filters.tools).toEqual(['Bash']))
    expect(chip('Tool calls (1) ▾')).toBeTruthy()
  })

  it('says so when no turn matches the filters', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([], { total: 3, matched: 0 }))
    render(<Harness initial={{ ...NO_TURN_FILTERS, errors: true }} />)
    expect(await screen.findByText('No turns match these filters.')).toBeTruthy()
    expect(screen.getByText('Showing 0 of 3 turns')).toBeTruthy()
  })

  it('loads the next 100 matches on Load more and appends them', async () => {
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        turnSummary({ turnId: `u${from + i}`, number: from + i, preview: `Prompt ${from + i}` })
      )
    api.transcript.turns
      .mockResolvedValueOnce(turnsPage(page(1, 100), { total: 150, matched: 150 }))
      .mockResolvedValueOnce(turnsPage(page(101, 50), { total: 150, matched: 150 }))
    const user = userEvent.setup()
    render(<Harness />)
    expect(await screen.findByText('Loaded 100 of 150')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('Loaded 150 of 150')).toBeTruthy()
    expect(api.transcript.turns).toHaveBeenLastCalledWith({
      sessionId: 's1',
      offset: 100,
      limit: 100
    })
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
    expect(screen.getAllByRole('listitem')).toHaveLength(150)
  }, 15_000)

  it('fails with a message when the turns cannot be loaded', async () => {
    api.transcript.turns.mockRejectedValue(new Error('x'))
    render(<Harness />)
    expect(await screen.findByText(/The turns could not be loaded/)).toBeTruthy()
  })
})

describe('TurnList without the file (stored figures)', () => {
  const second = figures({
    turnId: 'u2',
    number: 2,
    erroredCalls: 0,
    erroredTools: [],
    erroredCost: { value: null, label: 'estimated' },
    tools: [{ name: 'Grep', calls: 3 }],
    toolCalls: 3
  })
  beforeEach(() => {
    api.sessions.turnFigures.mockResolvedValue({
      ok: true,
      data: turnFigures({ rows: [figures(), second] })
    })
  })

  it('shows the banner, "Prompt text unavailable" and the stored figures', async () => {
    render(<Harness />)
    expect(await screen.findByText('Message text is unavailable.')).toBeTruthy()
    expect(screen.getAllByText('Prompt text unavailable')).toHaveLength(2)
    expect(screen.getByText('2 turns')).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Turns' }).textContent).toContain('120k tokens')
  })

  it('disables Slash commands with the reason', async () => {
    render(<Harness />)
    await screen.findByText('Message text is unavailable.')
    const slash = chip('Slash commands')
    expect(slash.hasAttribute('disabled')).toBe(true)
    expect(slash.getAttribute('title')).toBe('Needs message text, which is unavailable')
  })

  it('ignores a Slash filter kept from another session, without clearing the stored choice', async () => {
    const onFilters = vi.fn()
    const kept = { ...NO_TURN_FILTERS, slash: true }
    render(<TurnList sessionId="s1" refreshKey={0} filters={kept} onFilters={onFilters} />)
    await screen.findByText('Message text is unavailable.')
    expect(chip('Slash commands').getAttribute('aria-pressed')).toBe('false')
    expect(chip('All').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText('2 turns')).toBeTruthy()
    expect(screen.getAllByText('Prompt text unavailable')).toHaveLength(2)
    expect(onFilters).not.toHaveBeenCalled()
  })

  it('lists the stored Session start row when something landed before the first prompt', async () => {
    const start = figures({ turnId: null, number: null, promptedAt: null })
    api.sessions.turnFigures.mockResolvedValue({
      ok: true,
      data: turnFigures({ rows: [start, figures()] })
    })
    render(<Harness />)
    const row = (await screen.findByText('Session start')).closest('article')!
    expect(row.className).toContain('border-dashed')
    expect(row.textContent).toContain('120k tokens')
    expect(screen.getAllByText('Prompt text unavailable')).toHaveLength(1)
  })

  it('expands to the stored figures and the reason', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const head = (await screen.findAllByRole('button', { name: /Prompt text unavailable/ }))[0]
    await user.click(head)
    const body = document.getElementById(head.getAttribute('aria-controls')!)!
    expect(body.textContent).toContain(
      'Message text is unavailable for this turn: Claude’s file for this session was not found.'
    )
    expect(body.textContent).toContain('Stored figures')
  })

  it('names the reason for a file outside the sources', async () => {
    api.transcript.turns.mockResolvedValue({
      ok: true,
      data: { status: 'missing', reason: 'outside_sources' }
    })
    render(<Harness />)
    expect(await screen.findByText(/outside the folders Cognivo reads/)).toBeTruthy()
  })

  it('filters the stored rows here with the same predicate, and counts tools from them', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('2 turns')
    await user.click(chip('Errors'))
    expect(await screen.findByText('Showing 1 of 2 turns')).toBeTruthy()
    expect(screen.getAllByText('Prompt text unavailable')).toHaveLength(1)
    await user.click(chip('All'))
    await user.click(chip('Tool calls ▾'))
    const dialog = screen.getByRole('dialog', { name: 'Tools' })
    expect(within(dialog).getByRole('checkbox', { name: /Grep/ })).toBeTruthy()
    await user.click(within(dialog).getByRole('checkbox', { name: /Grep/ }))
    expect(await screen.findByText('Showing 1 of 2 turns')).toBeTruthy()
  })
})

const twoTurns = () =>
  turnsPage([
    turnSummary({ turnId: 'u1', number: 1, preview: 'alpha needle' }),
    turnSummary({ turnId: 'u2', number: 2, preview: 'beta needle' })
  ])

function setupFind(): void {
  api.transcript.turns.mockResolvedValue(twoTurns())
  api.transcript.turn.mockImplementation(({ turnId }: { turnId: string }) =>
    Promise.resolve(
      turnContent([{ kind: 'text', text: `reply in ${turnId} with a needle` }], turnId)
    )
  )
  api.transcript.find.mockResolvedValue(
    findResult([
      { turnId: 'u1', count: 1, index: 0 },
      { turnId: 'u2', count: 2, index: 1 }
    ])
  )
}
const box = () => screen.getByRole('searchbox', { name: 'Find in this session' })
const status = () => document.querySelector('[role="search"] [aria-live]')!.textContent

describe('Find in this session', () => {
  it('counts the matching turns, opens the first, and marks the text', async () => {
    setupFind()
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('alpha needle', { exact: false })
    expect(status()).toBe('')
    await user.type(box(), 'needle')
    await waitFor(() => expect(status()).toBe('1 of 2 turns'))
    expect(api.transcript.find).toHaveBeenCalledWith({ sessionId: 's1', query: 'needle' })
    const row = screen.getAllByRole('button', { name: /needle/ })[0]
    await waitFor(() => expect(row.getAttribute('aria-expanded')).toBe('true'))
    const body = document.getElementById(row.getAttribute('aria-controls')!)!
    await waitFor(() => expect(body.querySelector('mark')?.textContent).toBe('needle'))
  })

  it('steps with Enter, Shift+Enter, the arrows and the buttons, wrapping around', async () => {
    setupFind()
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('alpha needle', { exact: false })
    await user.type(box(), 'needle')
    await waitFor(() => expect(status()).toBe('1 of 2 turns'))
    await user.keyboard('{Enter}')
    expect(status()).toBe('2 of 2 turns')
    await user.keyboard('{Enter}')
    expect(status()).toBe('1 of 2 turns')
    await user.keyboard('{Shift>}{Enter}{/Shift}')
    expect(status()).toBe('2 of 2 turns')
    await user.keyboard('{ArrowUp}')
    expect(status()).toBe('1 of 2 turns')
    await user.keyboard('{ArrowDown}')
    expect(status()).toBe('2 of 2 turns')
    await user.click(screen.getByRole('button', { name: 'Next match' }))
    expect(status()).toBe('1 of 2 turns')
    await user.click(screen.getByRole('button', { name: 'Previous match' }))
    expect(status()).toBe('2 of 2 turns')
  })

  it('says when nothing matches, and Escape clears the query and the count', async () => {
    setupFind()
    api.transcript.find.mockResolvedValue(findResult([]))
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('alpha needle', { exact: false })
    await user.type(box(), 'zzz')
    await waitFor(() => expect(status()).toBe('No matches'))
    await user.keyboard('{Escape}')
    expect((box() as HTMLInputElement).value).toBe('')
    await waitFor(() => expect(status()).toBe(''))
  })

  it('searches only the turns the filters keep', async () => {
    setupFind()
    const user = userEvent.setup()
    render(<Harness initial={{ ...NO_TURN_FILTERS, errors: true }} />)
    await screen.findByText('alpha needle', { exact: false })
    await user.type(box(), 'needle')
    await waitFor(() => expect(api.transcript.find).toHaveBeenCalled())
    expect(api.transcript.find.mock.calls.at(-1)![0]).toEqual({
      sessionId: 's1',
      query: 'needle',
      filters: { ...NO_TURN_FILTERS, errors: true }
    })
  })

  it('pages in a match that is beyond the loaded turns before opening it', async () => {
    const page = (from: number, n: number) =>
      Array.from({ length: n }, (_, i) =>
        turnSummary({ turnId: `u${from + i}`, number: from + i + 1, preview: `turn ${from + i}` })
      )
    api.transcript.turns.mockImplementation(
      ({ offset, limit }: { offset: number; limit: number }) =>
        Promise.resolve(
          turnsPage(page(offset, Math.min(limit, 150 - offset)), { total: 150, matched: 150 })
        )
    )
    api.transcript.turn.mockImplementation(({ turnId }: { turnId: string }) =>
      Promise.resolve(turnContent([{ kind: 'text', text: 'late needle' }], turnId))
    )
    api.transcript.find.mockResolvedValue(findResult([{ turnId: 'u140', count: 1, index: 140 }]))
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('turn 0')
    await user.type(box(), 'needle')
    const late = (await screen.findByText('turn 140', {}, { timeout: 4000 })).closest('button')!
    await waitFor(() => expect(late.getAttribute('aria-expanded')).toBe('true'))
    // The second request was sized to reach index 140 (41 more turns), not a whole page.
    expect(api.transcript.turns.mock.calls[1][0]).toMatchObject({ offset: 100, limit: 41 })
  })

  it('says so when the search fails, rather than "No matches"', async () => {
    setupFind()
    api.transcript.find.mockResolvedValue({ ok: false, error: 'not_found' })
    const user = userEvent.setup()
    render(<Harness />)
    await screen.findByText('alpha needle', { exact: false })
    await user.type(box(), 'needle')
    await waitFor(() => expect(status()).toMatch(/could not search/))
  })

  it('is disabled with a visible hint when Claude’s file is missing', async () => {
    api.transcript.turns.mockResolvedValue({
      ok: true,
      data: { status: 'missing', reason: 'file_missing' }
    })
    render(<Harness />)
    await screen.findAllByText('Prompt text unavailable')
    expect((box() as HTMLInputElement).disabled).toBe(true)
    expect(screen.getByText('Find needs message text, which is unavailable.')).toBeTruthy()
    expect(api.transcript.find).not.toHaveBeenCalled()
  })
})

describe('landing on a call', () => {
  const jumpTo = (callKey: string, turnId: string | null = 'u1') => ({ turnId, callKey, nonce: 1 })

  it('opens the turn, outlines the call, and reports it is done', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary()]))
    api.transcript.turn.mockResolvedValue(turnContent([toolEntry({ callKey: 'tuX' })]))
    const done = vi.fn()
    render(
      <TurnList
        sessionId="s1"
        refreshKey={0}
        filters={NO_TURN_FILTERS}
        onFilters={() => {}}
        jump={jumpTo('tuX')}
        onJumpDone={done}
      />
    )
    const call = await waitFor(() => {
      const el = document.querySelector('[data-call="tuX"]')
      if (!el) throw new Error('not drawn')
      return el
    })
    await waitFor(() => expect(call.className).toContain('outline-accent'))
    await waitFor(() => expect(done).toHaveBeenCalled())
  })

  it('takes the outline off after a moment, even once the jump is done', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary()]))
    api.transcript.turn.mockResolvedValue(turnContent([toolEntry({ callKey: 'tuX' })]))
    function Host(): React.JSX.Element {
      const [jump, setJump] = useState<ReturnType<typeof jumpTo> | null>(jumpTo('tuX'))
      return (
        <TurnList
          sessionId="s1"
          refreshKey={0}
          filters={NO_TURN_FILTERS}
          onFilters={() => {}}
          jump={jump}
          onJumpDone={() => setJump(null)}
        />
      )
    }
    render(<Host />)
    const call = () => document.querySelector('[data-call="tuX"]')
    await waitFor(() => expect(call()?.className).toContain('outline-accent'))
    await waitFor(() => expect(call()?.className).not.toContain('outline-accent'), {
      timeout: 4000
    })
  })

  it('opens the subagent runs around a call inside one', async () => {
    api.transcript.turns.mockResolvedValue(turnsPage([turnSummary()]))
    api.transcript.turn.mockResolvedValue(
      turnContent([subagentEntry({ entries: [toolEntry({ callKey: 'inner' })] })])
    )
    render(
      <TurnList
        sessionId="s1"
        refreshKey={0}
        filters={NO_TURN_FILTERS}
        onFilters={() => {}}
        jump={jumpTo('inner')}
      />
    )
    await waitFor(() => expect(document.querySelector('[data-call="inner"]')).toBeTruthy())
    expect(screen.getByRole('button', { name: 'Hide entries (1)' })).toBeTruthy()
  })

  it('opens the stored row, with its reason, when the file is missing', async () => {
    const done = vi.fn()
    render(
      <TurnList
        sessionId="s1"
        refreshKey={0}
        filters={NO_TURN_FILTERS}
        onFilters={() => {}}
        jump={jumpTo('tuX')}
        onJumpDone={done}
      />
    )
    expect(await screen.findByText(/Message text is unavailable for this turn/)).toBeTruthy()
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(document.querySelector('[data-call]')).toBeNull()
    expect(api.transcript.turn).not.toHaveBeenCalled()
  })
})
