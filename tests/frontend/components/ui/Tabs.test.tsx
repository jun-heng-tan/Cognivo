import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { TabPanel, Tabs } from '@renderer/components/ui/Tabs'
afterEach(cleanup)

const TABS = [
  { id: 'a', label: 'Overview' },
  { id: 'b', label: 'Turns' }
] as const

function Harness() {
  const [tab, setTab] = useState<'a' | 'b'>('a')
  return (
    <>
      <Tabs label="Views" idBase="x" tabs={TABS} value={tab} onChange={setTab} />
      <TabPanel idBase="x" id={tab}>
        Panel {tab}
      </TabPanel>
    </>
  )
}

describe('Tabs', () => {
  it('selects with a click and the arrow keys, wrapping around', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const overview = screen.getByRole('tab', { name: 'Overview' })
    expect(overview.getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel', { name: 'Overview' }).textContent).toBe('Panel a')
    await user.click(screen.getByRole('tab', { name: 'Turns' }))
    expect(screen.getByRole('tabpanel', { name: 'Turns' })).toBeTruthy()
    await user.keyboard('{ArrowRight}')
    expect(overview.getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(overview)
    expect(screen.getByRole('tab', { name: 'Turns' }).tabIndex).toBe(-1)
  })
})
