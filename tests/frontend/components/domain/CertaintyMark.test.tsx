import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { CertaintyMark } from '@renderer/components/domain/CertaintyMark'

describe('CertaintyMark', () => {
  it('always shows the word', () => {
    render(<CertaintyMark label="estimated" />)
    expect(screen.getByText('estimated')).toBeTruthy()
  })
  it.each([
    ['measured', 'text-ok'],
    ['estimated', 'text-accent'],
    ['inferred', 'text-series-4']
  ] as const)('%s uses its tone', (label, tone) => {
    render(<CertaintyMark label={label} />)
    expect(screen.getByText(label).parentElement!.className).toContain(tone)
  })
  it('shows the rule in a tooltip, not a disclosure', () => {
    render(<CertaintyMark label="estimated" rule="Sum of turns" />)
    const tip = screen.getByRole('tooltip', { hidden: true })
    expect(tip.textContent).toBe('Sum of turns')
    expect(document.querySelector('details')).toBeNull()
  })
  it('the mark is focusable and described by its tooltip', () => {
    render(<CertaintyMark label="measured" rule="Read from history" />)
    const pill = screen.getByText('measured').parentElement!
    const tip = screen.getByRole('tooltip', { hidden: true })
    expect(pill.tabIndex).toBe(0)
    expect(pill.getAttribute('aria-describedby')).toBe(tip.id)
  })
  it('without a rule has no tooltip and no tab stop', () => {
    render(<CertaintyMark label="inferred" />)
    expect(screen.queryByRole('tooltip', { hidden: true })).toBeNull()
    expect(screen.getByText('inferred').parentElement!.hasAttribute('tabindex')).toBe(false)
  })
})
