import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Highlight } from '@renderer/components/ui/Highlight'

afterEach(cleanup)
const marks = (c: HTMLElement): (string | null)[] =>
  [...c.querySelectorAll('mark')].map((m) => m.textContent)

describe('Highlight', () => {
  it('leaves the text plain for an empty or blank query', () => {
    const { container } = render(<Highlight text="abc" query="  " />)
    expect(container.querySelector('mark')).toBeNull()
    expect(container.textContent).toBe('abc')
  })

  it('treats regular expression characters as plain text', () => {
    const { container } = render(<Highlight text="a.b axb (c)* [d]" query="a.b" />)
    expect(marks(container)).toEqual(['a.b'])
    const other = render(<Highlight text="x (c)* y" query="(c)*" />)
    expect(marks(other.container)).toEqual(['(c)*'])
  })

  it('keeps every character when lowercasing would change the text’s length', () => {
    const { container } = render(<Highlight text="İstanbul find Find" query="find" />)
    expect(container.textContent).toBe('İstanbul find Find')
    expect(marks(container)).toEqual(['find', 'Find'])
  })
})
