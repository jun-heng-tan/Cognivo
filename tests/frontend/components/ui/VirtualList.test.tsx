import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createRef } from 'react'
import { VirtualList, type VirtualListHandle } from '@renderer/components/ui/VirtualList'

afterEach(() => {
  cleanup()
  // Remove the mocked height set in a test.
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight
})

const items = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}`, name: `Row ${i}` }))
const list = (extra: { itemHeight?: number } = {}) => (
  <VirtualList
    label="Rows"
    items={items}
    itemKey={(r) => r.id}
    renderItem={(r) => <span>{r.name}</span>}
    estimateHeight={20}
    overscan={2}
    {...extra}
  />
)

describe('VirtualList', () => {
  it('draws every row when the area has no height (jsdom)', () => {
    render(list())
    expect(screen.getAllByRole('listitem')).toHaveLength(100)
  })

  it('is a focusable, named scroll area', () => {
    render(list())
    const area = screen.getByRole('list', { name: 'Rows' })
    expect(area.getAttribute('tabindex')).toBe('0')
  })

  it('draws only the rows in view, plus the overscan, and moves the window on scroll', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 100
    })
    render(list({ itemHeight: 20 }))
    const rows = () => screen.getAllByRole('listitem').map((r) => r.textContent)
    // 100px shows rows 0 to 4; the overscan adds 2 below.
    expect(rows()[0]).toBe('Row 0')
    expect(rows().length).toBeLessThan(15)
    expect(screen.queryByText('Row 50')).toBeNull()

    fireEvent.scroll(screen.getByRole('list', { name: 'Rows' }), { target: { scrollTop: 1000 } })
    expect(screen.getByText('Row 50')).toBeTruthy()
    expect(screen.queryByText('Row 0')).toBeNull()
  })

  it('calls onNearEnd when the view comes within the distance of the last row, not before', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 100
    })
    const onNearEnd = vi.fn()
    render(
      <VirtualList
        label="Rows"
        items={items}
        itemKey={(r) => r.id}
        renderItem={(r) => <span>{r.name}</span>}
        estimateHeight={20}
        itemHeight={20}
        nearEndPx={50}
        onNearEnd={onNearEnd}
      />
    )
    const area = screen.getByRole('list', { name: 'Rows' })
    // 100 rows of 20px is 2000px; the view is 100px tall.
    fireEvent.scroll(area, { target: { scrollTop: 1000 } })
    expect(onNearEnd).not.toHaveBeenCalled()
    fireEvent.scroll(area, { target: { scrollTop: 1860 } })
    expect(onNearEnd).toHaveBeenCalled()
  })

  it('does not call onNearEnd when the area has no height, and draws the footer', () => {
    const onNearEnd = vi.fn()
    render(
      <VirtualList
        label="Rows"
        items={items}
        itemKey={(r) => r.id}
        renderItem={(r) => <span>{r.name}</span>}
        estimateHeight={20}
        onNearEnd={onNearEnd}
        footer={<button type="button">More</button>}
      />
    )
    expect(onNearEnd).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'More' })).toBeTruthy()
  })
})

describe('VirtualList scrollToKey', () => {
  it('returns false for a key that is not in the list, true for one that is', () => {
    const ref = createRef<VirtualListHandle>()
    render(
      <VirtualList
        ref={ref}
        label="Rows"
        items={items}
        itemKey={(r) => r.id}
        renderItem={(r) => <span>{r.name}</span>}
        estimateHeight={20}
      />
    )
    expect(ref.current!.scrollToKey('nope')).toBe(false)
    expect(ref.current!.scrollToKey('r50')).toBe(true)
  })

  it('scrolls the area to the row’s offset', () => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 100
    })
    const ref = createRef<VirtualListHandle>()
    render(
      <VirtualList
        ref={ref}
        label="Rows"
        items={items}
        itemKey={(r) => r.id}
        renderItem={(r) => <span>{r.name}</span>}
        estimateHeight={20}
        itemHeight={20}
      />
    )
    ref.current!.scrollToKey('r10')
    expect(screen.getByRole('list', { name: 'Rows' }).scrollTop).toBe(10 * 20 - 8)
  })
})
