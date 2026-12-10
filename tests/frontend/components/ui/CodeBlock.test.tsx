import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CodeBlock } from '@renderer/components/ui/CodeBlock'

afterEach(cleanup)
const lines = (n: number): string => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join('\n')

describe('CodeBlock', () => {
  it('shows its label and keeps line breaks', () => {
    const { container } = render(<CodeBlock label="Result" text={'a\nb'} />)
    expect(screen.getByText('Result')).toBeTruthy()
    expect(container.querySelector('pre')!.textContent).toBe('a\nb')
  })

  it('cuts to maxLines and offers the rest; the choice is the parent’s', async () => {
    const onExpand = vi.fn()
    const user = userEvent.setup()
    const { container, rerender } = render(
      <CodeBlock text={lines(10)} maxLines={6} onExpand={onExpand} />
    )
    expect(container.querySelector('pre')!.textContent).toBe(lines(6))
    await user.click(screen.getByRole('button', { name: 'Show 4 more lines' }))
    expect(onExpand).toHaveBeenCalledOnce()
    rerender(<CodeBlock text={lines(10)} maxLines={6} expanded onExpand={onExpand} />)
    expect(container.querySelector('pre')!.textContent).toBe(lines(10))
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('has no button when the text fits', () => {
    render(<CodeBlock text={lines(6)} maxLines={6} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('tints old and new text', () => {
    const { container, rerender } = render(<CodeBlock text="x" tone="old" />)
    expect(container.querySelector('pre')!.className).toContain('bg-bad-soft')
    rerender(<CodeBlock text="x" tone="new" />)
    expect(container.querySelector('pre')!.className).toContain('bg-ok-soft')
  })

  it('marks every match of the query, ignoring case', () => {
    const { container } = render(<CodeBlock text="Foo and foo and FOO" query="foo" />)
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual([
      'Foo',
      'foo',
      'FOO'
    ])
  })
})
