import { describe, expect, it, vi } from 'vitest'
import { createUnsavedGuard } from '../../../src/main/app/unsaved-guard'

function setup() {
  const deps = { request: vi.fn(), closeWindow: vi.fn(), quit: vi.fn() }
  const event = () => ({ preventDefault: vi.fn() })
  return { deps, event, guard: createUnsavedGuard(deps) }
}

describe('createUnsavedGuard', () => {
  it('lets a close and a quit through when nothing is unsaved', () => {
    const { deps, event, guard } = setup()
    const close = event()
    const quit = event()
    guard.onWindowClose(close)
    expect(guard.onBeforeQuit(quit)).toBe(false)
    expect(close.preventDefault).not.toHaveBeenCalled()
    expect(quit.preventDefault).not.toHaveBeenCalled()
    expect(deps.request).not.toHaveBeenCalled()
  })

  it('holds a close back with unsaved edits and finishes it on confirm', () => {
    const { deps, event, guard } = setup()
    guard.setUnsaved(true)
    const e = event()
    guard.onWindowClose(e)
    expect(e.preventDefault).toHaveBeenCalledOnce()
    expect(deps.request).toHaveBeenCalledWith('close')
    // Discard and leave reports the cleared edits before it confirms.
    guard.setUnsaved(false)
    guard.confirm()
    expect(deps.closeWindow).toHaveBeenCalledOnce()
    expect(deps.quit).not.toHaveBeenCalled()
  })

  it('holds a quit back and quits on confirm, even after a close request', () => {
    const { deps, event, guard } = setup()
    guard.setUnsaved(true)
    expect(guard.onBeforeQuit(event())).toBe(true)
    guard.onWindowClose(event())
    expect(deps.request.mock.calls).toEqual([['quit'], ['close']])
    guard.confirm()
    expect(deps.quit).toHaveBeenCalledOnce()
    expect(deps.closeWindow).not.toHaveBeenCalled()
  })

  it('after confirm, the next close goes through', () => {
    const { event, guard } = setup()
    guard.setUnsaved(true)
    guard.onWindowClose(event())
    guard.confirm()
    const e = event()
    guard.onWindowClose(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
  })

  it('confirm without a held-back action does nothing', () => {
    const { deps, guard } = setup()
    guard.confirm()
    expect(deps.closeWindow).not.toHaveBeenCalled()
    expect(deps.quit).not.toHaveBeenCalled()
  })
})
