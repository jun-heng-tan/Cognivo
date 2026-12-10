import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
afterEach(cleanup)

import { Chip, ChipGroup } from '@renderer/components/ui/Chip'

describe('Chip', () => {
  it('toggles with aria-pressed inside a labelled group', async () => {
    const onClick = vi.fn()
    render(
      <ChipGroup label="Health">
        <Chip selected onClick={onClick}>
          Smooth
        </Chip>
        <Chip selected={false}>Rough</Chip>
      </ChipGroup>
    )
    expect(screen.getByRole('group', { name: 'Health' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Smooth' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Rough' }).getAttribute('aria-pressed')).toBe('false')
    await userEvent.setup().click(screen.getByRole('button', { name: 'Smooth' }))
    expect(onClick).toHaveBeenCalledOnce()
  })
  it('uses radio semantics when asked', () => {
    render(
      <Chip selected semantics="radio">
        7 days
      </Chip>
    )
    expect(screen.getByRole('radio', { name: '7 days' }).getAttribute('aria-checked')).toBe('true')
  })
})
