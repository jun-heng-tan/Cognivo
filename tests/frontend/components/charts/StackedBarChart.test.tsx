import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  StackedBarChart,
  type StackedBucket,
  type StackedSeries
} from '@renderer/components/charts/StackedBarChart'

afterEach(cleanup)

const SERIES: StackedSeries[] = [
  { key: 'opus', label: 'claude-opus-4', series: 1 },
  { key: 'sonnet', label: 'claude-sonnet-4', series: 2 }
]
const BUCKETS: StackedBucket[] = [
  { key: 'a', label: 'Oct 1', total: 4, values: [3, 1] },
  { key: 'b', label: 'Oct 2', total: null, values: [null, null] },
  { key: 'c', label: 'Oct 3', total: 2, values: [0, 2] }
]
const fmt = (v: number): string => `$${v.toFixed(2)}`

function renderChart(extra: Partial<Parameters<typeof StackedBarChart>[0]> = {}) {
  return render(
    <StackedBarChart
      title="Cost per day"
      series={SERIES}
      buckets={BUCKETS}
      format={fmt}
      {...extra}
    />
  )
}

const bars = (): HTMLElement[] => screen.getAllByRole('img')

describe('StackedBarChart', () => {
  it('stacks segments in series order with heights proportional to the highest total', () => {
    const { container } = renderChart()
    const first = container.querySelector('[data-bucket="a"]')!
    const segs = [...first.querySelectorAll<HTMLElement>('[data-series]')]
    expect(segs.map((s) => s.dataset.series)).toEqual(['opus', 'sonnet'])
    expect(segs.map((s) => s.style.height)).toEqual(['75%', '25%'])
    expect(segs[0]!.className).toContain('bg-series-1')
    expect(segs[1]!.className).toContain('bg-series-2')
    // A zero value draws no segment.
    const third = container.querySelector('[data-bucket="c"]')!
    expect(
      [...third.querySelectorAll<HTMLElement>('[data-series]')].map((s) => s.dataset.series)
    ).toEqual(['sonnet'])
    expect(third.querySelector<HTMLElement>('[data-series]')!.style.height).toBe('50%')
  })

  it('draws a bucket with no data as a hatched bar, never zero', () => {
    const { container } = renderChart()
    const missing = container.querySelector('[data-bucket="b"]')!
    expect(missing.querySelector('[data-missing]')).not.toBeNull()
    expect(missing.getAttribute('aria-label')).toBe('Oct 2: Not available')
  })

  it('names each bar with its total and split by series', () => {
    renderChart()
    expect(bars()[0]!.getAttribute('aria-label')).toBe(
      'Oct 1: $4.00. claude-opus-4: $3.00; claude-sonnet-4: $1.00.'
    )
  })

  it('summarises the chart as text', () => {
    renderChart()
    const fig = screen.getByRole('figure', { name: 'Cost per day' })
    expect(fig.getAttribute('aria-describedby')).toBeTruthy()
    expect(
      screen.getByText('Cost per day: 3 bars. 1 with no data. Highest: Oct 1, $4.00.')
    ).toBeTruthy()
  })

  it('says when no bucket has data', () => {
    renderChart({ buckets: [{ key: 'x', label: 'Oct 9', total: null, values: [null, null] }] })
    expect(screen.getByText('Cost per day: no data for any of 1 periods.')).toBeTruthy()
  })

  it('shows the split in a tooltip on hover and on focus', async () => {
    renderChart()
    fireEvent.mouseEnter(bars()[0]!)
    const tip = screen.getByTestId('stacked-tooltip')
    expect(tip.textContent).toContain('$4.00 · Oct 1')
    expect(tip.textContent).toContain('$3.00claude-opus-4')
    expect(tip.textContent).toContain('$1.00claude-sonnet-4')
    fireEvent.mouseLeave(bars()[0]!.parentElement!)
    expect(screen.queryByTestId('stacked-tooltip')).toBeNull()

    const user = userEvent.setup()
    await user.tab()
    expect(document.activeElement).toBe(bars()[0])
    expect(screen.getByTestId('stacked-tooltip').textContent).toContain('Oct 1')
  })

  it('is one Tab stop; arrow keys, Home and End move between bars', async () => {
    renderChart()
    const user = userEvent.setup()
    expect(bars().map((b) => b.tabIndex)).toEqual([0, -1, -1])
    await user.tab()
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(bars()[1])
    expect(screen.getByTestId('stacked-tooltip').textContent).toContain('Not available')
    await user.keyboard('{End}')
    expect(document.activeElement).toBe(bars()[2])
    await user.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(bars()[2])
    await user.keyboard('{Home}')
    expect(document.activeElement).toBe(bars()[0])
    await user.keyboard('{ArrowLeft}')
    expect(document.activeElement).toBe(bars()[0])
    expect(bars().map((b) => b.tabIndex)).toEqual([0, -1, -1])
  })

  it('names every series in a legend, and has none for one series', () => {
    renderChart()
    const legend = screen.getByRole('list', { name: 'Legend' })
    expect(
      within(legend)
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(['claude-opus-4', 'claude-sonnet-4'])
    cleanup()
    renderChart({
      series: [SERIES[0]!],
      buckets: [{ key: 'a', label: 'Oct 1', total: 1, values: [1] }]
    })
    expect(screen.queryByRole('list', { name: 'Legend' })).toBeNull()
  })

  it('shows the same data as a table', async () => {
    renderChart()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'View as table' }))
    const table = screen.getByRole('table', { name: 'Cost per day as a table' })
    const rows = within(table).getAllByRole('row')
    expect(rows.map((r) => r.textContent)).toEqual([
      'PeriodTotalclaude-opus-4claude-sonnet-4',
      'Oct 1$4.00$3.00$1.00',
      'Oct 2Not availableNot availableNot available',
      'Oct 3$2.00$0.00$2.00'
    ])
    expect(screen.getByRole('button', { name: 'View as chart' }).getAttribute('aria-pressed')).toBe(
      'true'
    )
  })
})
