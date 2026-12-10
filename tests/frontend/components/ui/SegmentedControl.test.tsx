import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
afterEach(cleanup)

import { useState } from 'react'
import { SegmentedControl } from '@renderer/components/ui/SegmentedControl'

function Harness(): React.JSX.Element {
  const [v, setV] = useState('7d')
  return (
    <SegmentedControl
      label="Range"
      value={v}
      onChange={setV}
      options={[
        { value: '7d', label: '7 days' },
        { value: '30d', label: '30 days' },
        { value: '90d', label: '90 days' }
      ]}
    />
  )
}

describe('SegmentedControl', () => {
  it('uses radio semantics and arrow keys', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.getByRole('radiogroup', { name: 'Range' })).toBeTruthy()
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: '7 days' }))
    await user.keyboard('{ArrowRight}')
    const next = screen.getByRole('radio', { name: '30 days' })
    expect(next.getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(next)
    await user.keyboard('{End}')
    expect(screen.getByRole('radio', { name: '90 days' }).getAttribute('aria-checked')).toBe('true')
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('radio', { name: '7 days' }).getAttribute('aria-checked')).toBe('true')
  })

  it('with no value, checks nothing and keeps the first chip tabbable', async () => {
    const user = userEvent.setup()
    render(
      <SegmentedControl
        label="Range"
        value={null}
        onChange={() => {}}
        options={[
          { value: '7d', label: '7 days' },
          { value: '30d', label: '30 days' }
        ]}
      />
    )
    for (const r of screen.getAllByRole('radio'))
      expect(r.getAttribute('aria-checked')).toBe('false')
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: '7 days' }))
  })
})
