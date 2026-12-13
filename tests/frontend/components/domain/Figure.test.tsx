import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { Figure } from '@renderer/components/domain/Figure'
import { formatUsd } from '@renderer/lib/format'

describe('Figure', () => {
  it('renders Not available and the reason for null, never 0', () => {
    render(
      <Figure value={null} certainty="measured" unavailableReason="No pricing for this model" />
    )
    expect(screen.getByText('Not available')).toBeTruthy()
    expect(screen.getByText('No pricing for this model')).toBeTruthy()
    expect(screen.queryByText('0')).toBeNull()
  })
  it('formats micro-dollars', () => {
    expect(formatUsd(1_234_500_000)).toBe('$1,234.50')
    expect(formatUsd(1500)).toBe('$0.0015')
    render(<Figure value={2_500_000} format="usd" certainty="estimated" />)
    expect(screen.getByText('$2.50')).toBeTruthy()
    expect(screen.getByText('estimated')).toBeTruthy()
  })
})

describe('Figure mark placement', () => {
  it('shows the mark below the value by default', () => {
    render(<Figure label="Spend" value={5} certainty="estimated" />)
    expect(screen.getByText('estimated')).toBeTruthy()
    expect(screen.getByText('Spend')).toBeTruthy()
  })
  it('none leaves the mark out', () => {
    render(<Figure label="Spend" value={5} certainty="estimated" markPlacement="none" />)
    expect(screen.queryByText('estimated')).toBeNull()
    expect(screen.getByText('5')).toBeTruthy()
  })
  it('formats a mean rating with one decimal', () => {
    render(<Figure value={4.333} format="rating" unit="/ 5" certainty="measured" />)
    expect(screen.getByText('4.3')).toBeTruthy()
    expect(screen.getByText('/ 5')).toBeTruthy()
  })
})
