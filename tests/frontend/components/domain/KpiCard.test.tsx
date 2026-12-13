import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { KpiCard, KpiGrid } from '@renderer/components/domain/KpiCard'
import { TokenTile } from '@renderer/components/domain/TokenTile'

describe('KpiCard and TokenTile', () => {
  it('KpiCard shows value, mark and footnote', () => {
    render(
      <KpiGrid>
        <KpiCard label="Sessions" value={42} certainty="measured" footnote="Last 30 days" />
      </KpiGrid>
    )
    expect(screen.getByText('42')).toBeTruthy()
    expect(screen.getByText('measured')).toBeTruthy()
    expect(screen.getByText('Last 30 days')).toBeTruthy()
  })
  it('KpiCard never shows 0 for null', () => {
    render(
      <KpiCard label="Spend" value={null} certainty="estimated" unavailableReason="No prices" />
    )
    expect(screen.getByText('Not available')).toBeTruthy()
    expect(screen.getByText('No prices')).toBeTruthy()
  })
  it('KpiCard puts the label and one mark in a top row, mark last', () => {
    render(<KpiCard label="Spend" value={5} certainty="estimated" rule="From token prices" />)
    const marks = screen.getAllByText('estimated')
    expect(marks).toHaveLength(1)
    const label = screen.getByText('Spend')
    const header = label.parentElement!
    expect(header.className).toContain('justify-between')
    expect(header.firstElementChild).toBe(label)
    expect(header.lastElementChild!.contains(marks[0]!)).toBe(true)
    expect(screen.getByRole('tooltip', { hidden: true }).textContent).toBe('From token prices')
  })
  it('TokenTile names the token type and caption', () => {
    render(<TokenTile series={3} label="Output" value={1200} certainty="measured" caption="≈ $4" />)
    expect(screen.getByText('Output')).toBeTruthy()
    expect(screen.getByText('1,200')).toBeTruthy()
    expect(screen.getByText('≈ $4')).toBeTruthy()
  })
  it('KpiGrid is four-up by default and five-up on request', () => {
    const { container, rerender } = render(<KpiGrid>x</KpiGrid>)
    expect(container.querySelector('.grid')?.className).toContain('grid-cols-4')
    rerender(<KpiGrid columns={5}>x</KpiGrid>)
    expect(container.querySelector('.grid')?.className).toContain('grid-cols-5')
  })
})
