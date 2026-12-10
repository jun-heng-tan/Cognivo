import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
afterEach(cleanup)

import { LineChart } from '@renderer/components/charts/LineChart'

const points = [
  { x: 'Mon', y: 1 },
  { x: 'Tue', y: null },
  { x: 'Wed', y: 3 }
]

function renderChart(): void {
  render(
    <LineChart
      points={points}
      yFormat={(y) => `$${y}`}
      xFormat={(x) => String(x)}
      title="Cost per day"
      description="Daily cost"
    />
  )
}

describe('LineChart', () => {
  it('is a labelled figure and breaks the line at null', () => {
    renderChart()
    expect(screen.getByRole('figure', { name: 'Cost per day' })).toBeTruthy()
    const d = document.querySelector('path')!.getAttribute('d')!
    expect(d.match(/M/g)).toHaveLength(2)
  })
  it('navigates points with the keyboard and reads out exact values', async () => {
    const user = userEvent.setup()
    renderChart()
    await user.tab() // toggle button
    await user.tab() // first point
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Mon: $1')
    await user.keyboard('{ArrowRight}')
    expect(screen.getByText('Tue: Not available').getAttribute('aria-live')).toBe('polite')
    await user.keyboard('{End}')
    expect(screen.getByText('Wed: $3')).toBeTruthy()
    await user.keyboard('{Home}')
    expect(screen.getByText('Mon: $1')).toBeTruthy()
  })
  it('toggles to a table', async () => {
    const user = userEvent.setup()
    renderChart()
    await user.click(screen.getByRole('button', { name: 'View as table' }))
    expect(screen.getByRole('table')).toBeTruthy()
    expect(screen.getByText('Not available')).toBeTruthy()
  })
})
