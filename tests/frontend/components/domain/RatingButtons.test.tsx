import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RatingButtons } from '@renderer/components/domain/RatingButtons'
afterEach(cleanup)

describe('RatingButtons', () => {
  it('shows five numbered buttons with the scale ends and no Clear when not rated', () => {
    render(<RatingButtons value={null} onChange={vi.fn()} />)
    const group = screen.getByRole('group', { name: 'Rating' })
    expect(group.textContent).toContain('1 = Poor')
    expect(group.textContent).toContain('5 = Excellent')
    expect(screen.getAllByRole('button', { pressed: false })).toHaveLength(5)
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull()
  })

  it('picks a score, unrates when it is pressed again, and clears', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const { rerender } = render(<RatingButtons value={null} onChange={onChange} />)
    await user.click(screen.getByRole('button', { name: '4 of 5' }))
    expect(onChange).toHaveBeenLastCalledWith(4)
    rerender(<RatingButtons value={4} onChange={onChange} />)
    expect(screen.getByRole('button', { name: '4 of 5' }).getAttribute('aria-pressed')).toBe('true')
    await user.click(screen.getByRole('button', { name: '4 of 5' }))
    expect(onChange).toHaveBeenLastCalledWith(null)
    await user.click(screen.getByRole('button', { name: 'Clear' }))
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
})
