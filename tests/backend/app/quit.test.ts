import { describe, expect, it, vi, type Mock } from 'vitest'
import { createQuitHandler, type QuitDeps } from '../../../src/main/app/quit'

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const event = (): { preventDefault: Mock } => ({ preventDefault: vi.fn() })

function setup(over: Partial<QuitDeps> = {}): {
  deps: QuitDeps & { exit: Mock; closeHandles: Mock }
  calls: string[]
} {
  const calls: string[] = []
  const deps = {
    shutdownRunner: vi.fn(async () => void calls.push('shutdown')),
    closeHandles: vi.fn(() => void calls.push('close')),
    exit: vi.fn((c: number) => void calls.push(`exit:${c}`)),
    log: vi.fn((e: string) => void calls.push(e)),
    ...over
  }
  return { deps: deps as typeof deps & { exit: Mock; closeHandles: Mock }, calls }
}

describe('createQuitHandler', () => {
  it('stops the runner, closes handles, then exits the process (not a second quit)', async () => {
    const { deps, calls } = setup()
    const q = createQuitHandler(deps)
    const e = event()
    q.onBeforeQuit(e)
    expect(e.preventDefault).toHaveBeenCalled()
    await flush()
    expect(calls).toEqual(['shutdown', 'close', 'app.quit', 'exit:0'])
    expect(deps.shutdownRunner).toHaveBeenCalledWith(3000)
  })

  it('reports isQuitting from the first before-quit, so activate will not reopen a window', () => {
    const q = createQuitHandler(setup().deps)
    expect(q.isQuitting()).toBe(false)
    q.onBeforeQuit(event())
    expect(q.isQuitting()).toBe(true)
  })

  it('runs cleanup once when quit is requested repeatedly', async () => {
    const { deps } = setup()
    const q = createQuitHandler(deps)
    const second = event()
    q.onBeforeQuit(event())
    q.onBeforeQuit(second)
    expect(second.preventDefault).toHaveBeenCalled()
    await flush()
    expect(deps.closeHandles).toHaveBeenCalledTimes(1)
    expect(deps.exit).toHaveBeenCalledTimes(1)
  })

  it('still exits when there is no runner (recovery boot)', async () => {
    const { deps } = setup({ shutdownRunner: undefined })
    createQuitHandler(deps).onBeforeQuit(event())
    await flush()
    expect(deps.exit).toHaveBeenCalledWith(0)
  })

  it('still closes and exits when the runner shutdown rejects or closing throws', async () => {
    const { deps } = setup({
      shutdownRunner: vi.fn(async () => {
        throw new Error('boom')
      }),
      closeHandles: vi.fn(() => {
        throw new Error('close failed')
      })
    })
    createQuitHandler(deps).onBeforeQuit(event())
    await flush()
    expect(deps.closeHandles).toHaveBeenCalled()
    expect(deps.exit).toHaveBeenCalledWith(0)
  })
})
