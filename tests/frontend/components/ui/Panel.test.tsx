import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
afterEach(cleanup)

import { Panel } from '@renderer/components/ui/Panel'
import { Section } from '@renderer/components/ui/Section'

describe('Panel and Section', () => {
  it('Panel renders a heading and children', () => {
    render(
      <Panel title="Costs">
        <p>body</p>
      </Panel>
    )
    expect(screen.getByRole('heading', { name: 'Costs' })).toBeTruthy()
    expect(screen.getByText('body')).toBeTruthy()
  })
  it('Section renders title and description', () => {
    render(<Section title="Usage" description="By day" />)
    expect(screen.getByRole('heading', { level: 2, name: 'Usage' })).toBeTruthy()
    expect(screen.getByText('By day')).toBeTruthy()
  })
})
