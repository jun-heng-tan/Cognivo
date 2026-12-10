import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { emptyDashboard, fullDashboard } from '@renderer/features/dashboard/test-data'
import { KpiRow } from '@renderer/features/dashboard/sections/KpiRow'
import { SpendByModel } from '@renderer/features/dashboard/sections/SpendByModel'
import { SpendByProject } from '@renderer/features/dashboard/sections/SpendByProject'
import { SpendPerDay } from '@renderer/features/dashboard/sections/SpendPerDay'
import { TokenUsage } from '@renderer/features/dashboard/sections/TokenUsage'

afterEach(cleanup)

describe('KpiRow', () => {
  it('shows four KPIs; unavailable ones say Not available with a reason, never 0', () => {
    render(<KpiRow data={fullDashboard()} />)
    expect(screen.getByText('$12.00')).toBeTruthy()
    expect(screen.getByText('No tool calls were made in this range.')).toBeTruthy()
    expect(screen.getByText(/Rated sessions/)).toBeTruthy()
    expect(screen.getAllByText('Not available')).toHaveLength(2)
    expect(screen.getByText('Across 2 projects')).toBeTruthy()
  })

  it('does not invent a spend figure when there is none', () => {
    render(<KpiRow data={emptyDashboard()} />)
    expect(screen.queryByText('$0.00')).toBeNull()
  })
})

describe('SpendPerDay', () => {
  it('draws a dashed no-data bar for null buckets', () => {
    const { container } = render(<SpendPerDay data={fullDashboard()} />)
    expect(screen.getByRole('heading', { name: 'Spend per day' })).toBeTruthy()
    expect(container.querySelectorAll('i[title$="Not available"]')).toHaveLength(1)
  })

  it('says so when no bucket has a cost', () => {
    render(<SpendPerDay data={emptyDashboard()} />)
    expect(screen.getByText('No spend to chart')).toBeTruthy()
  })
})

describe('SpendByProject', () => {
  it('shows the share as a progress bar', () => {
    render(<SpendByProject data={fullDashboard()} />)
    const bar = screen.getByRole('progressbar', { name: 'Share of spend: alpha' })
    expect(bar.getAttribute('aria-valuenow')).toBe('75')
  })
})

describe('SpendByModel', () => {
  it('shows real sessions and average, and Not available for a model with no recorded cost', () => {
    render(<SpendByModel data={fullDashboard()} />)
    const table = screen.getByRole('table', { name: 'Spend by model' })
    const rows = within(table).getAllByRole('row')
    expect(rows[1].textContent).toContain('$5.00')
    expect(rows[1].textContent).toContain('claude-sonnet')
    expect(rows[2].textContent).toContain('Not available')
    expect(screen.getByRole('img', { name: /Spend by model: claude-sonnet 100\.0%/ })).toBeTruthy()
  })

  it("shows each row's own reason for a missing cost", () => {
    const data = fullDashboard()
    data.byModel[1] = { ...data.byModel[1], reason: 'pricing_unavailable' }
    render(<SpendByModel data={data} />)
    const rows = within(screen.getByRole('table', { name: 'Spend by model' })).getAllByRole('row')
    expect(rows[2].textContent).toContain('Prices not loaded')
    expect(rows[2].textContent).not.toContain('Unpriced model')
  })

  it('states that spend is an estimate at API list prices', () => {
    render(<SpendByModel data={fullDashboard()} />)
    expect(screen.getByText(/Spend is an estimate at API list prices/)).toBeTruthy()
    expect(screen.getByText(/Pro and Max subscribers do not pay these amounts/)).toBeTruthy()
  })

  it('shows the unpriced notice with a working Pricing link only when usage is unpriced', async () => {
    const data = fullDashboard()
    const onOpenPricing = vi.fn()
    const { unmount } = render(<SpendByModel data={data} onOpenPricing={onOpenPricing} />)
    expect(screen.queryByText(/models without a price/)).toBeNull()
    unmount()
    data.headline.spend = { ...data.headline.spend, unpricedCount: 2 }
    render(<SpendByModel data={data} onOpenPricing={onOpenPricing} />)
    expect(
      screen.getByText(/Some usage is from models without a price and is not included/)
    ).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Pricing' }))
    expect(onOpenPricing).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/missing token counts/)).toBeNull()
  })

  it('explains incomplete usage without blaming prices or linking to Pricing', () => {
    const data = fullDashboard()
    data.headline.spend = { ...data.headline.spend, incompleteCount: 3 }
    render(<SpendByModel data={data} onOpenPricing={vi.fn()} />)
    expect(
      screen.getByText('Some requests were missing token counts and are not included.')
    ).toBeTruthy()
    expect(screen.queryByText(/models without a price/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Pricing' })).toBeNull()
  })
})

describe('TokenUsage', () => {
  it('shows four tiles with tokens, the token share bar and the per-model table', () => {
    render(<TokenUsage data={fullDashboard()} />)
    for (const n of ['Input', 'Output', 'Cache reads', 'Cache writes']) {
      expect(screen.getAllByText(n).length).toBeGreaterThan(0)
    }
    expect(screen.getByText('900,000')).toBeTruthy()
    expect(screen.getByRole('img', { name: /Tokens by type: Input 0\.1%/ })).toBeTruthy()
    const table = screen.getByRole('table', { name: 'Tokens by model' })
    expect(within(table).getAllByText('Not available').length).toBe(4)
  })

  it('explains the cache-read share when it is a majority of tokens', () => {
    render(<TokenUsage data={fullDashboard()} />)
    expect(screen.getByText(/Cache reads are 99\.3% of your tokens/)).toBeTruthy()
  })
})
