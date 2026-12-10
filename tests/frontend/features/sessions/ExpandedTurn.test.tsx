import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import type { TranscriptEntry } from '@shared/ipc-contract'
import { ExpandedTurn } from '@renderer/features/sessions/detail/turns/ExpandedTurn'
import { TurnUiContext } from '@renderer/features/sessions/detail/turns/turn-ui'
import { subagentEntry, toolEntry } from '../../helpers/test-api'

afterEach(cleanup)

/** Holds the open set like TurnList does. */
function Host({
  entries,
  query = '',
  hit = null
}: {
  entries: TranscriptEntry[]
  query?: string
  hit?: string | null
}): React.JSX.Element {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set())
  const toggle = (k: string): void =>
    setOpen((o) => {
      const n = new Set(o)
      if (!n.delete(k)) n.add(k)
      return n
    })
  return (
    <TurnUiContext.Provider value={{ query, hit, open, toggle }}>
      <ExpandedTurn scope="u1" content={{ status: 'ready', content: { turnId: 'u1', entries } }} />
    </TurnUiContext.Provider>
  )
}

describe('ExpandedTurn', () => {
  it('draws the entries in order, with sentence-case You and Claude', () => {
    const { container } = render(
      <Host
        entries={[{ kind: 'prompt', text: 'Fix it' }, { kind: 'text', text: 'On it' }, toolEntry()]}
      />
    )
    const text = container.textContent ?? ''
    expect(text.indexOf('Fix it')).toBeLessThan(text.indexOf('On it'))
    expect(text.indexOf('On it')).toBeLessThan(text.indexOf('npm test'))
    expect(screen.getByText('You')).toBeTruthy()
    expect(screen.getByText('Claude')).toBeTruthy()
  })

  it('says it is loading, failed or unavailable', () => {
    const { rerender } = render(<ExpandedTurn scope="u1" content={{ status: 'loading' }} />)
    expect(screen.getByText('Loading this turn…').getAttribute('aria-busy')).toBe('true')
    rerender(<ExpandedTurn scope="u1" content={{ status: 'failed' }} />)
    expect(screen.getByText(/could not be read/)).toBeTruthy()
    rerender(<ExpandedTurn scope="u1" content={{ status: 'missing', reason: 'file_missing' }} />)
    expect(screen.getByText(/Message text is unavailable for this turn/)).toBeTruthy()
  })

  it('keeps thinking closed until opened, and remembers it', async () => {
    const user = userEvent.setup()
    const { container } = render(<Host entries={[{ kind: 'thinking', text: 'hmm' }]} />)
    const d = container.querySelector('details')!
    expect(d.open).toBe(false)
    await user.click(screen.getByText('Thinking'))
    expect(container.querySelector('details')!.open).toBe(true)
  })

  it('shows old and new text of an Edit, and the content of a Write', () => {
    render(
      <Host
        entries={[
          toolEntry({
            callKey: 'e',
            tool: 'Edit',
            input: { summary: 'a.ts', edit: [{ old: 'const a = 1', new: 'const a = 2' }] }
          }),
          toolEntry({
            callKey: 'w',
            tool: 'Write',
            input: { summary: 'b.ts', write: 'hello file' }
          })
        ]}
      />
    )
    expect(screen.getByText('old_string')).toBeTruthy()
    expect(screen.getByText('const a = 1')).toBeTruthy()
    expect(screen.getByText('new_string')).toBeTruthy()
    expect(screen.getByText('const a = 2')).toBeTruthy()
    expect(screen.getByText('Content')).toBeTruthy()
    expect(screen.getByText('hello file')).toBeTruthy()
  })

  it('shows an errored and a rejected call with their word and result label', () => {
    render(
      <Host
        entries={[
          toolEntry({ callKey: 'bad', outcome: 'errored', output: 'boom' }),
          toolEntry({ callKey: 'no', outcome: 'rejected', output: 'denied' })
        ]}
      />
    )
    expect(screen.getByText('✕ Errored')).toBeTruthy()
    expect(screen.getByText('Result (error)')).toBeTruthy()
    expect(screen.getByText('⊘ Rejected')).toBeTruthy()
    expect(screen.getByText('Result (rejected)')).toBeTruthy()
  })

  it('cuts a long result at 6 lines and shows the rest on request', async () => {
    const user = userEvent.setup()
    const output = Array.from({ length: 9 }, (_, i) => `row ${i + 1}`).join('\n')
    render(<Host entries={[toolEntry({ output })]} />)
    expect(screen.queryByText(/row 9/)).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Show 3 more lines' }))
    expect(screen.getByText(/row 9/)).toBeTruthy()
  })

  it('notes truncated output, a missing result, and the response cost with its sharing', () => {
    render(
      <Host
        entries={[
          toolEntry({ callKey: 'a', outputTruncated: true, sharedBy: 2 }),
          toolEntry({
            callKey: 'b',
            output: null,
            responseCost: { value: null, label: 'estimated', reason: 'no_price' }
          })
        ]}
      />
    )
    expect(screen.getByText('Output cut at 200,000 characters.')).toBeTruthy()
    expect(screen.getByText('No result was recorded.')).toBeTruthy()
    expect(screen.getByText(/response cost ≈ \$0\.1200 · shared by 2 calls/)).toBeTruthy()
    expect(screen.getByText('response cost not available')).toBeTruthy()
  })

  it('outlines the call it was told to', () => {
    const { container } = render(<Host entries={[toolEntry({ callKey: 'x' })]} hit="x" />)
    expect(container.querySelector('[data-call="x"]')!.className).toContain('outline-accent')
  })

  it('shows a subagent run, its figures, and toggles its nested entries', async () => {
    const user = userEvent.setup()
    render(<Host entries={[subagentEntry()]} />)
    expect(screen.getByText('Subagent · Explore')).toBeTruthy()
    expect(screen.getByText('1 error')).toBeTruthy()
    expect(screen.queryByText('Looking in src/auth')).toBeNull()
    const btn = screen.getByRole('button', { name: 'View entries (1)' })
    await user.click(btn)
    expect(screen.getByText('Looking in src/auth')).toBeTruthy()
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    await user.click(screen.getByRole('button', { name: 'Hide entries (1)' }))
    expect(screen.queryByText('Looking in src/auth')).toBeNull()
  })

  it('says why a subagent’s entries are unavailable', () => {
    const { container } = render(
      <Host entries={[subagentEntry({ entries: null, missing: 'file_missing' })]} />
    )
    expect(within(container).getByText(/entries are unavailable/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /entries/ })).toBeNull()
  })

  it('draws slash commands, injected context and compaction as not prompts', () => {
    render(
      <Host
        entries={[
          { kind: 'slash', command: '/compact', args: 'now', output: 'done' },
          { kind: 'injected', label: 'Skill', text: 'ctx' },
          {
            kind: 'compaction',
            trigger: 'auto',
            preTokens: 150000,
            postTokens: 20000,
            summary: 'sum'
          }
        ]}
      />
    )
    expect(screen.getByText('/compact now')).toBeTruthy()
    expect(screen.getByText('slash command · not a prompt')).toBeTruthy()
    expect(screen.getByText('Skill · not a prompt')).toBeTruthy()
    expect(screen.getByText(/Context compacted/)).toBeTruthy()
  })

  it('marks the Find text in the entries', () => {
    const { container } = render(
      <Host entries={[{ kind: 'text', text: 'the Needle here' }]} query="needle" />
    )
    expect(container.querySelector('mark')!.textContent).toBe('Needle')
  })
})
