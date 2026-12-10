import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
afterEach(cleanup)

import { ConfirmDialog } from '@renderer/components/ui/ConfirmDialog'
import { Modal } from '@renderer/components/ui/Modal'

describe('Modal', () => {
  it('is a labelled modal dialog that traps focus and restores it on close', async () => {
    const user = userEvent.setup()
    function Host(): React.JSX.Element {
      const [open, setOpen] = useState(false)
      return (
        <>
          <button onClick={() => setOpen(true)}>Open</button>
          {open ? (
            <Modal title="Hello" onClose={() => setOpen(false)} footer={<button>Ok</button>}>
              <input aria-label="Name" />
            </Modal>
          ) : null}
        </>
      )
    }
    render(<Host />)
    const opener = screen.getByRole('button', { name: 'Open' })
    await user.click(opener)
    const dialog = screen.getByRole('dialog', { name: 'Hello' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const close = screen.getByRole('button', { name: 'Close' })
    expect(document.activeElement).toBe(close)
    await user.tab()
    expect(document.activeElement).toBe(screen.getByLabelText('Name'))
    await user.tab()
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ok' }))
    await user.tab()
    expect(document.activeElement).toBe(close)
    await user.tab({ shift: true })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ok' }))
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('closes with an X icon button named Close, not a text button', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <Modal title="T" onClose={onClose}>
        body
      </Modal>
    )
    const close = screen.getByTestId('dialog-close')
    expect(close.getAttribute('aria-label')).toBe('Close')
    expect(close.textContent).toBe('')
    expect(close.querySelector('svg')).toBeTruthy()
    await user.click(close)
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('wide dialogs use the wide width token', () => {
    render(
      <Modal title="T" size="wide" dismissible={false}>
        body
      </Modal>
    )
    expect(screen.getByTestId('dialog').className).toMatch(/wide/)
  })

  it('closes on Esc and outside click when dismissible', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <Modal title="T" onClose={onClose}>
        body
      </Modal>
    )
    await user.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledTimes(1)
    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)
    expect(onClose).toHaveBeenCalledTimes(2)
  })

  it('ignores Esc and outside click, and has no close button, when not dismissible', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <Modal title="T" onClose={onClose} dismissible={false}>
        body
      </Modal>
    )
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('dialog').parentElement as HTMLElement)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Close' })).toBeNull()
  })
})

describe('ConfirmDialog', () => {
  it('confirms and cancels', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    const onCancel = vi.fn()
    render(
      <ConfirmDialog title="Sure?" confirmLabel="Yes" onConfirm={onConfirm} onCancel={onCancel}>
        Really?
      </ConfirmDialog>
    )
    await user.click(screen.getByRole('button', { name: 'Yes' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onCancel).toHaveBeenCalledTimes(1)
  })

  it('enables confirm only on an exact typed match', async () => {
    const user = userEvent.setup()
    const onConfirm = vi.fn()
    render(
      <ConfirmDialog
        title="Delete"
        confirmLabel="Delete database"
        destructive
        typedConfirmation="DELETE"
        onConfirm={onConfirm}
        onCancel={() => {}}
      >
        This cannot be undone.
      </ConfirmDialog>
    )
    const confirm = screen.getByRole('button', { name: 'Delete database' }) as HTMLButtonElement
    const input = screen.getByRole('textbox')
    expect(confirm.disabled).toBe(true)
    await user.type(input, 'delete')
    expect(confirm.disabled).toBe(true)
    await user.clear(input)
    await user.type(input, 'DELETE ')
    expect(confirm.disabled).toBe(true)
    await user.clear(input)
    await user.type(input, 'DELETE')
    expect(confirm.disabled).toBe(false)
    await user.click(confirm)
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
