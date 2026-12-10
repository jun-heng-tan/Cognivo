import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { ProgressBar } from '@renderer/components/ui/ProgressBar'
import { SeriesSwatch } from '@renderer/components/ui/SeriesSwatch'
import { StackedBar } from '@renderer/components/ui/StackedBar'

describe('series parts', () => {
  it('swatch always has a name', () => {
    render(<SeriesSwatch series={2}>Input</SeriesSwatch>)
    expect(screen.getByText('Input')).toBeTruthy()
  })
  it('ProgressBar shows the percentage, and Not available for null', () => {
    const { rerender } = render(<ProgressBar label="Share" value={0.5} />)
    expect(screen.getByRole('progressbar', { name: 'Share' }).getAttribute('aria-valuenow')).toBe(
      '50'
    )
    rerender(<ProgressBar label="Share" value={null} />)
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getByText('Not available')).toBeTruthy()
  })
  it('StackedBar summarises shares as text', () => {
    render(
      <StackedBar
        label="Spend by model"
        segments={[
          { id: 'a', label: 'Opus', value: 3, series: 1 },
          { id: 'b', label: 'Sonnet', value: 1, series: 2 }
        ]}
      />
    )
    const label = screen.getByRole('img').getAttribute('aria-label') ?? ''
    expect(label).toContain('Opus')
    expect(label).toContain('Sonnet')
  })
})
