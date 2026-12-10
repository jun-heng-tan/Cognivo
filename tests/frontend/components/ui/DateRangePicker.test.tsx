import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { DateRangePicker } from '@renderer/components/ui/DateRangePicker'
import type { DayRange } from '@renderer/lib/dates'

afterEach(cleanup)

const TODAY = '2026-10-31' // a Saturday

function Harness({
  initial = null,
  earliest = null,
  onApply = vi.fn()
}: {
  initial?: DayRange | null
  earliest?: string | null
  onApply?: (r: DayRange) => void
}): React.JSX.Element {
  const [value, setValue] = useState<DayRange | null>(initial)
  return (
    <>
      <button>Outside</button>
      <DateRangePicker
        value={value}
        today={TODAY}
        earliest={earliest}
        onApply={(r) => {
          onApply(r)
          setValue(r)
        }}
      />
    </>
  )
}

const day = (name: string) => screen.getByRole('button', { name })
const dialog = () => screen.getByRole('dialog', { name: 'Choose a custom period' })
const apply = () => within(dialog()).getByRole('button', { name: 'Apply' })

describe('DateRangePicker', () => {
  it('opens from Custom…, picks a start and an end, and applies', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    render(<Harness onApply={onApply} />)
    const trigger = screen.getByRole('button', { name: 'Custom…' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await user.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(
      within(dialog())
        .getAllByRole('grid')
        .map((g) => g.getAttribute('aria-label'))
    ).toEqual(['September 2026', 'October 2026'])
    expect(apply()).toHaveProperty('disabled', true)
    await user.click(day('Saturday, October 3, 2026'))
    expect(screen.getByText('Now choose the last day.')).toBeTruthy()
    expect(apply()).toHaveProperty('disabled', true)
    await user.click(day('Sunday, October 18, 2026'))
    expect(screen.getByText('Oct 3 – Oct 18, 2026 · 16 days')).toBeTruthy()
    await user.click(apply())
    expect(onApply).toHaveBeenCalledWith({ from: '2026-10-03', to: '2026-10-18' })
    expect(screen.queryByRole('dialog')).toBeNull()
    const chip = screen.getByRole('button', { name: 'Custom period, Oct 3 – Oct 18, 2026' })
    expect(chip.getAttribute('aria-pressed')).toBe('true')
    expect(chip.textContent).toBe('Oct 3 – Oct 18, 2026')
    expect(document.activeElement).toBe(chip)
  })

  it('swaps the ends when the second day is earlier, and marks the span selected', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    render(<Harness onApply={onApply} />)
    await user.click(screen.getByRole('button', { name: 'Custom…' }))
    await user.click(day('Tuesday, October 20, 2026'))
    await user.click(day('Saturday, October 10, 2026'))
    const selected = within(dialog())
      .getAllByRole('gridcell')
      .filter((c) => c.getAttribute('aria-selected') === 'true')
    expect(selected).toHaveLength(11)
    await user.click(apply())
    expect(onApply).toHaveBeenCalledWith({ from: '2026-10-10', to: '2026-10-20' })
  })

  it('disables future days and days before the first recorded day', async () => {
    const user = userEvent.setup()
    render(<Harness earliest="2026-09-15" />)
    await user.click(screen.getByRole('button', { name: 'Custom…' }))
    expect(day('Saturday, October 31, 2026')).toHaveProperty('disabled', false)
    expect(day('Saturday, October 31, 2026').getAttribute('aria-current')).toBe('date')
    expect(day('Monday, September 14, 2026')).toHaveProperty('disabled', true)
    expect(day('Tuesday, September 15, 2026')).toHaveProperty('disabled', false)
    expect(within(dialog()).getByRole('button', { name: 'Next month' })).toHaveProperty(
      'disabled',
      true
    )
    expect(within(dialog()).getByRole('button', { name: 'Previous month' })).toHaveProperty(
      'disabled',
      true
    )
  })

  it('navigates months', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    await user.click(screen.getByRole('button', { name: 'Custom…' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Previous month' }))
    expect(
      within(dialog())
        .getAllByRole('grid')
        .map((g) => g.getAttribute('aria-label'))
    ).toEqual(['August 2026', 'September 2026'])
    await user.click(within(dialog()).getByRole('button', { name: 'Next month' }))
    expect(within(dialog()).getByRole('grid', { name: 'October 2026' })).toBeTruthy()
  })

  it('a shortcut fills the draft', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    render(<Harness onApply={onApply} />)
    await user.click(screen.getByRole('button', { name: 'Custom…' }))
    await user.click(within(dialog()).getByRole('button', { name: 'Last month' }))
    expect(screen.getByText('Sep 1 – Sep 30, 2026 · 30 days')).toBeTruthy()
    const nav = within(dialog()).getByRole('navigation', { name: 'Shortcuts' })
    expect(
      within(nav).getByRole('button', { name: 'Last month' }).getAttribute('aria-current')
    ).toBe('true')
    expect(
      within(nav).getByRole('button', { name: 'This month' }).getAttribute('aria-current')
    ).toBeNull()
    await user.click(apply())
    expect(onApply).toHaveBeenCalledWith({ from: '2026-09-01', to: '2026-09-30' })
  })

  it('Cancel, Escape and a click outside close without applying', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    render(<Harness onApply={onApply} />)
    const trigger = screen.getByRole('button', { name: 'Custom…' })

    await user.click(trigger)
    await user.click(day('Saturday, October 3, 2026'))
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    await user.click(trigger)
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    await user.click(trigger)
    await user.click(screen.getByRole('button', { name: 'Outside' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onApply).not.toHaveBeenCalled()
  })

  it('works from the keyboard: arrows, Page keys and Enter', async () => {
    const user = userEvent.setup()
    const onApply = vi.fn()
    render(<Harness onApply={onApply} />)
    await user.tab()
    await user.tab()
    await user.keyboard('{Enter}')
    // Focus starts on today, the only tabbable day.
    expect(document.activeElement).toBe(day('Saturday, October 31, 2026'))
    await user.keyboard('{ArrowUp}') // Oct 24
    await user.keyboard('{ArrowLeft}') // Oct 23
    expect(document.activeElement).toBe(day('Friday, October 23, 2026'))
    await user.keyboard(
      '{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}'
    )
    // Stops at today.
    expect(document.activeElement).toBe(day('Saturday, October 31, 2026'))
    await user.keyboard('{PageUp}{PageUp}') // Sep 30, then Aug 30: day kept inside the month
    expect(document.activeElement).toBe(day('Sunday, August 30, 2026'))
    expect(within(dialog()).getByRole('grid', { name: 'August 2026' })).toBeTruthy()
    await user.keyboard('{Enter}')
    await user.keyboard('{Home}') // Monday Aug 24
    expect(document.activeElement).toBe(day('Monday, August 24, 2026'))
    await user.keyboard('{ArrowDown}{End}') // Aug 31, then Sunday Sep 6
    expect(document.activeElement).toBe(day('Sunday, September 6, 2026'))
    await user.keyboard(' ')
    expect(screen.getByText('Aug 30 – Sep 6, 2026 · 8 days')).toBeTruthy()
    await user.click(apply())
    expect(onApply).toHaveBeenCalledWith({ from: '2026-08-30', to: '2026-09-06' })
  })

  it('reopens on the applied span', async () => {
    const user = userEvent.setup()
    render(<Harness initial={{ from: '2026-06-01', to: '2026-06-10' }} />)
    await user.click(screen.getByRole('button', { name: 'Custom period, Jun 1 – Jun 10, 2026' }))
    expect(within(dialog()).getByRole('grid', { name: 'June 2026' })).toBeTruthy()
    expect(document.activeElement).toBe(day('Monday, June 1, 2026'))
    expect(screen.getByText('Jun 1 – Jun 10, 2026 · 10 days')).toBeTruthy()
  })
})
