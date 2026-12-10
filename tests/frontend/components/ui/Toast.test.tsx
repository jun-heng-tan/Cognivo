import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { TOAST_MS, Toast } from '@renderer/components/ui/Toast'
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

it('announces the message and dismisses it after 5 seconds', () => {
  const onDismiss = vi.fn()
  render(<Toast message={{ title: 'Deleted tag', detail: 'Two' }} onDismiss={onDismiss} />)
  expect(screen.getByRole('status').textContent).toBe('Deleted tagTwo')
  vi.advanceTimersByTime(TOAST_MS - 1)
  expect(onDismiss).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(onDismiss).toHaveBeenCalledOnce()
})

it('starts the time again for a new message', () => {
  const onDismiss = vi.fn()
  const { rerender } = render(<Toast message={{ title: 'One' }} onDismiss={onDismiss} />)
  vi.advanceTimersByTime(TOAST_MS - 1)
  rerender(<Toast message={{ title: 'Two' }} onDismiss={onDismiss} />)
  vi.advanceTimersByTime(TOAST_MS - 1)
  expect(onDismiss).not.toHaveBeenCalled()
})
