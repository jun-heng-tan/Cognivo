import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Pagination } from '@renderer/components/ui/Pagination'

afterEach(cleanup)

describe('Pagination', () => {
  it('shows the page and moves one page at a time', async () => {
    const onPage = vi.fn()
    const user = userEvent.setup()
    render(<Pagination page={2} pageCount={3} pageSize={10} onPage={onPage} />)
    expect(screen.getByRole('navigation', { name: 'Pages' }).textContent).toContain(
      'Page 2 of 3 · 10 per page'
    )
    await user.click(screen.getByRole('button', { name: '← Previous' }))
    await user.click(screen.getByRole('button', { name: 'Next →' }))
    expect(onPage.mock.calls).toEqual([[1], [3]])
  })

  it('disables the buttons at the ends and while disabled', () => {
    const { rerender } = render(
      <Pagination page={1} pageCount={1} pageSize={10} onPage={() => undefined} />
    )
    expect(screen.getByRole('button', { name: '← Previous' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Next →' }).hasAttribute('disabled')).toBe(true)
    rerender(
      <Pagination
        page={2}
        pageCount={3}
        pageSize={10}
        onPage={() => undefined}
        disabled
        previousLabel="Newer"
        nextLabel="Older"
      />
    )
    expect(screen.getByRole('button', { name: '← Newer' }).hasAttribute('disabled')).toBe(true)
    expect(screen.getByRole('button', { name: 'Older →' }).hasAttribute('disabled')).toBe(true)
  })
})
