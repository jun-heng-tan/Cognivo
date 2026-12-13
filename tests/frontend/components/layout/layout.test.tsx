import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
afterEach(cleanup)

import { AppShell } from '@renderer/components/layout/AppShell'
import { PageHeader } from '@renderer/components/layout/PageHeader'
import { Sidebar, type NavGroup } from '@renderer/components/layout/Sidebar'

const groups: NavGroup[] = [
  { id: 'see', label: 'See', items: [{ id: 'overview', label: 'Overview' }] },
  { id: 'setup', label: 'Setup', items: [{ id: 'privacy', label: 'Privacy' }] }
]

describe('AppShell, Sidebar and PageHeader', () => {
  it('draws only the given items and marks the current page', async () => {
    const onNavigate = vi.fn()
    render(
      <AppShell
        sidebar={
          <Sidebar
            brand="Cognivo"
            groups={groups}
            currentId="overview"
            onNavigate={onNavigate}
            footer="Runs only on this computer."
          />
        }
      >
        <PageHeader title="Overview" description="Where it went" actions={<button>Act</button>} />
      </AppShell>
    )
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Overview' }).getAttribute('aria-current')).toBe(
      'page'
    )
    expect(screen.queryByRole('button', { name: 'Sessions' })).toBeNull()
    expect(screen.getByText('Runs only on this computer.')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Skip to content' })).toBeTruthy()
    expect(screen.getByRole('main')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeTruthy()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Privacy' }))
    expect(onNavigate).toHaveBeenCalledWith('privacy')
  })
})
