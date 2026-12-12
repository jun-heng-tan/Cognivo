import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
afterEach(cleanup)

import { Tooltip } from '@renderer/components/ui/Tooltip'

describe('Tooltip', () => {
  it('makes the trigger focusable and describes it with the tip', async () => {
    const user = userEvent.setup()
    render(<Tooltip tip="Previous period: $1.00">▲ 23%</Tooltip>)
    const trigger = screen.getByText('▲ 23%')
    const tip = screen.getByRole('tooltip', { hidden: true })
    expect(tip.textContent).toBe('Previous period: $1.00')
    expect(trigger.getAttribute('aria-describedby')).toBe(tip.id)
    await user.tab()
    expect(document.activeElement).toBe(trigger)
  })
  it('lines up with the start or the end of the trigger', () => {
    render(
      <>
        <Tooltip tip="a" align="start">
          x
        </Tooltip>
        <Tooltip tip="b">y</Tooltip>
      </>
    )
    const [a, b] = screen.getAllByRole('tooltip', { hidden: true })
    expect(a.className).toContain('left-0')
    expect(b.className).toContain('right-0')
  })
})
