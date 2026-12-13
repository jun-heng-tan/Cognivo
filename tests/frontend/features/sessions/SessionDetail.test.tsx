import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LeaveGuardProvider } from '@renderer/app/providers/LeaveGuard'
import { SessionDetail } from '@renderer/features/sessions/detail/SessionDetail'
import { useSessionsState } from '@renderer/features/sessions/useSessionsState'
import { installApi, sessionDetail } from '../../helpers/test-api'

let api: ReturnType<typeof installApi>
beforeEach(() => {
  api = installApi('granted')
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** The detail on the real store, so a tab or view change takes effect. */
function Harness({ onBack }: { onBack: () => void }): React.JSX.Element {
  const store = useSessionsState()
  return (
    <SessionDetail
      sessionId="s1"
      refreshKey={0}
      tab={store.detailTab}
      onTab={store.setDetailTab}
      turns={{
        view: store.turnsView,
        onView: store.setTurnsView,
        filters: store.callFilters,
        onFilters: store.setCallFilters,
        turnFilters: store.turnFilters,
        onTurnFilters: store.setTurnFilters,
        sort: store.callSort,
        onSort: store.setCallSort
      }}
      onShowCalls={store.showCalls}
      onBack={onBack}
    />
  )
}

function renderDetail(onBack = vi.fn()) {
  render(
    <LeaveGuardProvider>
      <Harness onBack={onBack} />
    </LeaveGuardProvider>
  )
  return onBack
}
const rail = () => screen.getByRole('complementary', { name: 'Your labels for this session' })
const update = () => within(rail()).getByRole('button', { name: 'Update' })

describe('SessionDetail overview', () => {
  it('shows the figures with certainty, the models table and the session details', async () => {
    renderDetail()
    const main = await screen.findByRole('tabpanel', { name: 'Overview' })
    expect(screen.getByRole('heading', { level: 1, name: 'Fix login redirect' })).toBeTruthy()
    expect(main.textContent).toContain('$6.20')
    expect(main.textContent).toContain('2 unpriced responses left out')
    expect(main.textContent).toContain('2.6M')
    expect(main.textContent).toContain('48 min')
    expect(main.textContent).toContain('of 1 h 12 min elapsed')
    expect(main.textContent).toContain('8 typed prompts')
    const models = within(main).getByRole('table', { name: 'Tokens and estimated cost by model' })
    expect(
      within(models)
        .getAllByRole('row')
        .map((r) => r.textContent)
    ).toEqual([
      'ModelTokensCostShare of cost',
      'claude-opus-5-52.3M≈ $5.4888.0%',
      'claude-haiku-5-5319k≈ $0.720012.0%',
      'Total2.6M≈ $6.20'
    ])
    expect(main.textContent).toContain('+112')
    expect(main.textContent).toContain('/Users/me/code/payments-api')
  })

  const panel = (name: string) => screen.getByRole('region', { name })

  it('shows skills with calls, subagent cost and a total that matches the session', async () => {
    renderDetail()
    const table = await screen.findByRole('table', { name: 'Tokens and estimated cost by skill' })
    expect(
      within(table)
        .getAllByRole('row')
        .map((r) => r.textContent)
    ).toEqual([
      'SkillCallsTokensCostShare of cost',
      'debugging2610k≈ $1.84incl. ≈ $0.4100 subagents30.0%',
      'testing1No responses attributed',
      'No skill2.0M≈ $4.3670.0%',
      'Total2.6M≈ $6.20'
    ])
  })

  it('shows the Tools table with the rest rows and a total that matches the session', async () => {
    renderDetail()
    const table = await screen.findByRole('table', {
      name: 'Calls, errors, tokens and estimated cost by tool'
    })
    expect(
      within(table)
        .getAllByRole('row')
        .map((r) => r.textContent)
    ).toEqual([
      'ToolCallsErrorsTokensCostShare of cost',
      'Read140900k≈ $2.1034.0%',
      'Bash112700k≈ $1.5024.0%',
      'Grep20Only in responses with several tools',
      'Several tools600k≈ $1.4023.0%',
      'No tool call429k≈ $1.2019.0%',
      'Total4022.6M≈ $6.20'
    ])
  })

  it('shows Spent on errors and opens the Calls view on Errors from See these calls', async () => {
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    const spent = panel('Spent on errors')
    expect(spent.textContent).toContain('≈ $0.9300')
    expect(spent.textContent).toContain(
      '15.0% of the session cost · 2 responses made an errored call'
    )
    expect(spent.textContent).toContain('Turn #3 · Edit, Bash · ≈ $0.9300')
    await userEvent.setup().click(within(spent).getByRole('button', { name: 'See these calls' }))
    expect(await screen.findByRole('tabpanel', { name: 'Turns' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Calls' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { name: 'Errors' }).getAttribute('aria-pressed')).toBe('true')
    await waitFor(() =>
      expect(api.sessions.calls).toHaveBeenLastCalledWith(
        expect.objectContaining({ sessionId: 's1', errors: true, tools: [] })
      )
    )
  })

  it('shows one row per turn from stored figures on the Turns tab when Claude’s file is missing, then switches to Calls', async () => {
    const user = userEvent.setup()
    renderDetail()
    await user.click(await screen.findByRole('tab', { name: 'Turns' }))
    const turns = await screen.findByRole('list', { name: 'Turns' })
    expect(turns.textContent).toContain('#1')
    expect(turns.textContent).toContain('2 tool calls')
    expect(turns.textContent).toContain('✕ 1 errored · Edit · ≈ $0.4800')
    expect(api.sessions.turnFigures).toHaveBeenCalledWith('s1')
    await user.click(screen.getByRole('radio', { name: 'Calls' }))
    expect(await screen.findByRole('table', { name: 'Tool calls' })).toBeTruthy()
  })

  it('says so, with no button, when no call errored', async () => {
    api.sessions.get.mockResolvedValue({
      ok: true,
      data: sessionDetail({
        summary: {
          ...sessionDetail().summary,
          spentOnErrors: {
            cost: { value: null, label: 'estimated', reason: 'no_errored_calls' },
            tokens: { value: null, label: 'measured', reason: 'no_responses' },
            share: null,
            responses: 0,
            unpriced: 0,
            turns: []
          }
        }
      })
    })
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    const spent = panel('Spent on errors')
    expect(spent.textContent).toContain('No errored calls in this session.')
    expect(within(spent).queryByRole('button', { name: 'See these calls' })).toBeNull()
  })

  it('shows the thread split, MCP servers, compactions and the other new facts', async () => {
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    expect(panel('Main thread and subagents').textContent).toContain('≈ $5.67')
    expect(panel('Main thread and subagents').textContent).toContain('≈ $0.53')
    expect(panel('MCP servers').textContent).toContain('3 (1 errored)')
    expect(panel('Compactions').textContent).toContain('229k to 29k tokens')
    expect(panel('Tokens by type').textContent).toContain('12k, part of output')
    expect(panel('Code and turns').textContent).toContain('6 files')
    expect(panel('Code and turns').textContent).toContain('20 min')
    const details = panel('Session details').textContent
    expect(details).toContain('main 1 turn')
    expect(details).toContain('medium (30 responses)')
    expect(details).toContain('Version 2.1.308 · cli')
  })

  it('lists subagent runs, five first, with descriptions read on demand', async () => {
    const user = userEvent.setup()
    const d = sessionDetail()
    const run = d.summary.subagents[0]!
    d.summary.subagents = Array.from({ length: 7 }, (_, i) => ({ ...run, agentId: `a${i + 1}` }))
    api.sessions.get.mockResolvedValue({ ok: true, data: d })
    renderDetail()
    const table = await screen.findByRole('table', { name: 'Subagent runs' })
    expect(await within(table).findByText('Find the redirect')).toBeTruthy()
    expect(api.sessions.subagentDescriptions).toHaveBeenCalledWith('s1')
    expect(within(table).getAllByText(/no description/)).toHaveLength(4)
    expect(within(table).getAllByRole('row')).toHaveLength(6)
    await user.click(screen.getByRole('button', { name: 'Show all 7' }))
    expect(within(table).getAllByRole('row')).toHaveLength(8)
    await user.click(screen.getByRole('button', { name: 'Show fewer' }))
    expect(within(table).getAllByRole('row')).toHaveLength(6)
  })

  it('keeps the subagent table when descriptions cannot be read', async () => {
    api.sessions.subagentDescriptions.mockRejectedValue(new Error('x'))
    renderDetail()
    const table = await screen.findByRole('table', { name: 'Subagent runs' })
    expect(await within(table).findByText(/could not be read/)).toBeTruthy()
    expect(table.textContent).toContain('Explore')
  })

  it('says so in one line when a section is empty, and reads no descriptions', async () => {
    const d = sessionDetail()
    Object.assign(d.summary, { skills: [], subagents: [], mcpServers: [], compactions: [] })
    d.summary.rejectedToolCalls = {
      value: null,
      label: 'measured',
      reason: 'no_permission_data'
    }
    api.sessions.get.mockResolvedValue({ ok: true, data: d })
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    for (const what of ['skills', 'subagents', 'MCP servers', 'compactions'])
      expect(screen.getByText(`No ${what} in this session.`)).toBeTruthy()
    expect(panel('Code and turns').textContent).toContain('Permission decisions not recorded')
    expect(api.sessions.subagentDescriptions).not.toHaveBeenCalled()
  })

  it('says why a figure is not available instead of 0', async () => {
    const d = sessionDetail()
    d.summary.activeMs = { value: null, label: 'measured', reason: 'missing_durations' }
    d.summary.linesAdded = { value: null, label: 'measured', reason: 'not_recorded' }
    api.sessions.get.mockResolvedValue({ ok: true, data: d })
    renderDetail()
    const main = await screen.findByRole('tabpanel', { name: 'Overview' })
    expect(main.textContent).toContain('Turn durations not recorded')
    expect(main.textContent).toContain('Claude Code recorded no line counts')
  })

  it('explains a session that is no longer stored', async () => {
    api.sessions.get.mockResolvedValue({ ok: false, error: 'not_found' })
    renderDetail()
    expect(await screen.findByText(/no longer stored/)).toBeTruthy()
  })
})

describe('SessionDetail labels', () => {
  it('starts with Update and Discard disabled and "No changes"', async () => {
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    expect(update()).toHaveProperty('disabled', true)
    expect(within(rail()).getByRole('button', { name: 'Discard' })).toHaveProperty('disabled', true)
    expect(rail().textContent).toContain('No changes')
    expect(rail().querySelectorAll('[data-edited]')).toHaveLength(0)
  })

  it('counts and marks edited fields, follows the title in the heading, and discards', async () => {
    const user = userEvent.setup()
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    const title = within(rail()).getByRole('textbox', { name: 'Title' })
    await user.clear(title)
    expect(screen.getByRole('heading', { level: 1, name: 'Login redirect loop' })).toBeTruthy()
    await user.type(title, 'Renamed')
    expect(screen.getByRole('heading', { level: 1, name: 'Renamed' })).toBeTruthy()
    await user.click(within(rail()).getByRole('button', { name: '4 of 5' }))
    expect(rail().textContent).toContain('2 fields edited')
    expect(rail().querySelectorAll('[data-edited]')).toHaveLength(2)
    expect(within(rail()).getAllByText('Edited')).toHaveLength(2)
    expect(update()).toHaveProperty('disabled', false)
    await user.click(within(rail()).getByRole('button', { name: 'Discard' }))
    expect(rail().textContent).toContain('No changes')
    expect(screen.getByRole('heading', { level: 1, name: 'Fix login redirect' })).toBeTruthy()
  })

  it('disables Update and explains why when the project is empty', async () => {
    const user = userEvent.setup()
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    await user.clear(within(rail()).getByRole('combobox', { name: 'Project' }))
    await user.click(within(rail()).getByRole('textbox', { name: 'Title' }))
    expect(within(rail()).getByRole('alert').textContent).toBe(
      'Choose or type a project. Every session belongs to one.'
    )
    expect(update()).toHaveProperty('disabled', true)
  })

  it('sends every field in one update, marks new names, then shows the saved state', async () => {
    const user = userEvent.setup()
    const saved = sessionDetail({
      labels: {
        title: 'Fix login redirect',
        project: 'client-x',
        task: 'JIRA-123',
        taskTypes: ['Bug fix'],
        tags: ['auth', 'bugfix', 'urgent'],
        rating: 5,
        note: 'Smooth'
      }
    })
    api.sessions.update.mockResolvedValue({ ok: true, data: saved })
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    const r = within(rail())
    const project = r.getByRole('combobox', { name: 'Project' })
    await user.clear(project)
    await user.type(project, 'client-x{Enter}')
    expect(r.getByText('New')).toBeTruthy()
    await user.type(r.getByRole('combobox', { name: 'Tags' }), 'urgent{Enter}')
    await user.click(r.getByRole('button', { name: '5 of 5' }))
    await user.type(r.getByRole('textbox', { name: 'Rating note' }), 'Smooth')
    expect(rail().textContent).toContain('4 fields edited')
    await user.click(update())
    expect(api.sessions.update).toHaveBeenCalledWith({
      sessionId: 's1',
      title: 'Fix login redirect',
      project: 'client-x',
      task: 'JIRA-123',
      taskTypes: ['Bug fix'],
      tags: ['auth', 'bugfix', 'urgent'],
      rating: 5,
      note: 'Smooth'
    })
    await waitFor(() => expect(rail().textContent).toMatch(/All changes saved at/))
    expect(update()).toHaveProperty('disabled', true)
  })

  it('keeps the edits and shows an alert when the update fails', async () => {
    const user = userEvent.setup()
    api.sessions.update.mockResolvedValue({ ok: false, error: 'busy' })
    renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    await user.click(within(rail()).getByRole('button', { name: '3 of 5' }))
    await user.click(update())
    expect((await within(rail()).findByRole('alert')).textContent).toContain('Your edits are kept')
    expect(rail().textContent).toContain('1 field edited')
  })

  it('asks before Back with unsaved edits: Keep editing stays, Discard and leave goes', async () => {
    const user = userEvent.setup()
    const onBack = renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    const back = screen.getByRole('button', { name: '← Back to Sessions' })
    await user.click(within(rail()).getByRole('button', { name: '2 of 5' }))
    await waitFor(() => expect(api.leaveGuard.setUnsaved).toHaveBeenLastCalledWith(true))
    await user.click(back)
    const dialog = screen.getByRole('dialog', { name: 'Leave without updating?' })
    expect(document.activeElement?.textContent).toBe('Keep editing')
    await user.click(within(dialog).getByRole('button', { name: 'Keep editing' }))
    expect(onBack).not.toHaveBeenCalled()
    expect(rail().textContent).toContain('1 field edited')
    await user.click(back)
    await user.click(screen.getByRole('button', { name: 'Discard and leave' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('leaves at once when nothing is edited', async () => {
    const user = userEvent.setup()
    const onBack = renderDetail()
    await screen.findByRole('tabpanel', { name: 'Overview' })
    await user.click(screen.getByRole('button', { name: '← Back to Sessions' }))
    expect(onBack).toHaveBeenCalledOnce()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
