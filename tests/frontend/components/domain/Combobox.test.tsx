import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { Combobox } from '@renderer/components/domain/Combobox'
afterEach(cleanup)

const OPTIONS = [
  { name: 'payments-api', detail: '24 sessions' },
  { name: 'docs-site', detail: '11 sessions' }
]

function Harness({ initial = '', onChange }: { initial?: string; onChange?: (v: string) => void }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <label htmlFor="p">Project</label>
      <Combobox
        id="p"
        kind="project"
        value={value}
        options={OPTIONS}
        onChange={(v) => {
          setValue(v)
          onChange?.(v)
        }}
      />
      <button type="button">elsewhere</button>
    </>
  )
}

describe('Combobox', () => {
  it('lists every name with its detail on focus, and filters as you type', async () => {
    const user = userEvent.setup()
    render(<Harness initial="payments-api" />)
    const input = screen.getByRole('combobox', { name: 'Project' })
    await user.click(input)
    expect(input.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'payments-api24 sessions',
      'docs-site11 sessions'
    ])
    await user.clear(input)
    await user.type(input, 'doc')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'docs-site11 sessions',
      'Create project “doc”new'
    ])
  })

  it('picks with the arrow keys and Enter, keeping the existing spelling', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    const input = screen.getByRole('combobox', { name: 'Project' })
    await user.type(input, 'DOCS')
    await user.keyboard('{ArrowDown}{ArrowUp}{Enter}')
    expect(onChange).toHaveBeenLastCalledWith('docs-site')
    expect(input).toHaveProperty('value', 'docs-site')
    expect(input.getAttribute('aria-expanded')).toBe('false')
  })

  it('marks a name that does not exist as New and keeps it on blur', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await user.type(screen.getByRole('combobox', { name: 'Project' }), '  client   x ')
    expect(screen.getByText('New')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'elsewhere' }))
    expect(onChange).toHaveBeenLastCalledWith('client x')
    expect(screen.getByText('New').getAttribute('title')).toBe('Will be created when you update')
  })

  it('creates from the Create row with the mouse', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    await user.type(screen.getByRole('combobox', { name: 'Project' }), 'web')
    await user.click(screen.getByRole('option', { name: /Create project “web”/ }))
    expect(onChange).toHaveBeenLastCalledWith('web')
  })

  it('closes on Escape without changing the value', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(<Harness initial="docs-site" onChange={onChange} />)
    const input = screen.getByRole('combobox', { name: 'Project' })
    await user.click(input)
    await user.keyboard('{Escape}')
    expect(input.getAttribute('aria-expanded')).toBe('false')
    expect(onChange).not.toHaveBeenCalled()
  })
})
