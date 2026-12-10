import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { BarList } from '@renderer/components/ui/BarList'

describe('BarList', () => {
  it('is a ranked list with value text', () => {
    render(
      <BarList
        label="Top projects"
        items={[
          { id: 'a', label: 'alpha', value: 10, valueText: '$10.00' },
          { id: 'b', label: 'beta', value: 5, valueText: '$5.00' }
        ]}
      />
    )
    const items = screen.getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0].textContent).toContain('alpha')
    expect(items[0].textContent).toContain('$10.00')
    expect(screen.getByRole('list', { name: 'Top projects' })).toBeTruthy()
  })
})
