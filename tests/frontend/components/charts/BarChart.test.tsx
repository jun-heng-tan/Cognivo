import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { BarChart } from '@renderer/components/charts/BarChart'

describe('BarChart', () => {
  it('summarises as text and marks null as no data, not zero', () => {
    const { container } = render(
      <BarChart
        title="Spend per day"
        bars={[
          { key: '1', label: '1 Nov', value: 5, valueText: '$5.00' },
          { key: '2', label: '2 Nov', value: null },
          { key: '3', label: '3 Nov', value: 2, valueText: '$2.00' }
        ]}
      />
    )
    const label = screen.getByRole('img').getAttribute('aria-label') ?? ''
    expect(label).toContain('1 with no data')
    expect(label).toContain('1 Nov')
    expect(container.querySelector('[title="2 Nov: Not available"]')).not.toBeNull()
    expect(screen.getByText('3 Nov')).toBeTruthy()
  })
  it('copes with no bars', () => {
    render(<BarChart title="Empty" bars={[]} />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('no data')
  })
})
