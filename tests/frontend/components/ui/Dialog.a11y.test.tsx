import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { ConsentModal } from '@renderer/features/consent/ConsentModal'
import { installApi } from '../../helpers/test-api'
import { Banner } from '@renderer/components/ui/Banner'
import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Modal } from '@renderer/components/ui/Modal'

afterEach(cleanup)

function Host({
  typed,
  destructive = true
}: {
  typed?: string
  destructive?: boolean
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return (
    <>
      <nav>
        <button onClick={() => setOpen(true)}>Open</button>
      </nav>
      <main>
        <button>Behind</button>
      </main>
      {open ? (
        <ConfirmDialog
          title="Delete it?"
          confirmLabel="Delete"
          destructive={destructive}
          typedConfirmation={typed}
          onConfirm={() => {}}
          onCancel={() => setOpen(false)}
        >
          <p>This cannot be undone.</p>
        </ConfirmDialog>
      ) : null}
    </>
  )
}

describe('dialog accessibility', () => {
  it('describes the dialog, makes the page behind inert, and restores it on close', async () => {
    const user = userEvent.setup()
    render(<Host typed="DELETE" />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    const dialog = screen.getByRole('dialog', { name: 'Delete it?' })
    expect(dialog.getAttribute('aria-describedby')).toBeTruthy()
    expect(
      document.getElementById(dialog.getAttribute('aria-describedby') as string)?.textContent
    ).toBe('This cannot be undone.')
    expect(screen.getByRole('navigation').hasAttribute('inert')).toBe(true)
    expect(screen.getByRole('main').hasAttribute('inert')).toBe(true)
    await user.keyboard('{Escape}')
    expect(document.querySelector('[inert]')).toBeNull()
  })

  it('typed destructive dialog: focus starts on the input, Tab and Shift+Tab stay inside, Esc returns focus to the opener', async () => {
    const user = userEvent.setup()
    render(<Host typed="DELETE" />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await user.click(opener)
    const input = screen.getByRole('textbox', { name: /Type DELETE to confirm/ })
    expect(document.activeElement).toBe(input)
    await user.tab() // Delete is disabled, so Cancel is next
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    await user.tab() // wraps to Close
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }))
    await user.tab({ shift: true }) // wraps back to the last enabled control
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('destructive dialog without typing focuses the least destructive control, Cancel', async () => {
    const user = userEvent.setup()
    render(<Host />)
    await user.click(screen.getByRole('button', { name: 'Open' }))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' }))
  })

  it('keeps focus in the dialog when the focused control disables itself', async () => {
    const user = userEvent.setup()
    function Busy(): React.JSX.Element {
      const [busy, setBusy] = useState(false)
      return (
        <Modal title="Busy" dismissible={false}>
          <button disabled={busy} onClick={() => setBusy(true)}>
            Go
          </button>
        </Modal>
      )
    }
    render(<Busy />)
    await user.click(screen.getByRole('button', { name: 'Go' }))
    expect(document.activeElement).toBe(screen.getByRole('dialog'))
  })

  it('consent modal: focus cycles inside, Esc is inert, the page behind is inert', async () => {
    installApi('not_granted')
    const user = userEvent.setup()
    render(
      <>
        <button>Page</button>
        <ConsentModal onGrant={vi.fn()} onNotNow={vi.fn()} />
      </>
    )
    const dialog = screen.getByRole('dialog', { name: 'Before Cognivo reads anything' })
    expect(
      screen.getByRole('button', { name: 'Page', hidden: true }).closest('[inert]')
    ).toBeTruthy()
    for (let i = 0; i < 6; i++) {
      expect(dialog.contains(document.activeElement)).toBe(true)
      await user.tab()
    }
    await user.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(dialog.contains(document.activeElement)).toBe(true)
  })

  it('banners: errors are alerts, other tones are polite status', () => {
    render(
      <>
        <Banner tone="error">Broke</Banner>
        <Banner tone="info">Saved</Banner>
      </>
    )
    expect(screen.getByRole('alert').textContent).toContain('Problem. Broke')
    expect(screen.getByRole('status').textContent).toContain('Note. Saved')
  })
})
