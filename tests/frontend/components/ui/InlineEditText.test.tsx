import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InlineEditText } from '@renderer/components/ui/InlineEditText'
afterEach(cleanup)

function setup(error: string | null = null) {
  const onSave = vi.fn()
  const onCancel = vi.fn()
  render(
    <InlineEditText
      label="New name"
      initial="auth"
      error={error}
      onSave={onSave}
      onCancel={onCancel}
    />
  )
  return { onSave, onCancel, user: userEvent.setup() }
}

it('starts focused with the text selected, and Enter saves what was typed', async () => {
  const { onSave, user } = setup()
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'New name' }))
  await user.keyboard('login{Enter}')
  expect(onSave).toHaveBeenCalledExactlyOnceWith('login')
})

it('Escape and Cancel leave without saving', async () => {
  const { onSave, onCancel, user } = setup()
  await user.keyboard('x{Escape}')
  await user.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(onCancel).toHaveBeenCalledTimes(2)
  expect(onSave).not.toHaveBeenCalled()
})

it('links its error to the field', () => {
  setup('Already exists.')
  const input = screen.getByRole('textbox', { name: 'New name' })
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(
    'Already exists.'
  )
})
