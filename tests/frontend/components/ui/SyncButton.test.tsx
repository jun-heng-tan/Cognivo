import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
afterEach(cleanup)

import { SyncButton } from '@renderer/components/ui/SyncButton'

describe('SyncButton', () => {
  it('syncs on click and reports status in a live region', async () => {
    const onSync = vi.fn()
    render(<SyncButton running={false} onSync={onSync} statusText="Last synced 2 min ago" />)
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sync now' }))
    expect(onSync).toHaveBeenCalledOnce()
    expect(screen.getByRole('status').textContent).toBe('Last synced 2 min ago')
  })
  it('is busy and does not start a second run', async () => {
    const onSync = vi.fn()
    render(<SyncButton running onSync={onSync} />)
    const button = screen.getByRole('button', { name: 'Syncing…' })
    expect(button.getAttribute('aria-busy')).toBe('true')
    await userEvent.setup().click(button)
    expect(onSync).not.toHaveBeenCalled()
  })
})
