import { describe, expect, it, vi, type Mock } from 'vitest'
import type Database from 'better-sqlite3'
import { createAppContext, type AppContext } from '../../../src/main/app/context'
import type { ImportRunner } from '../../../src/main/worker/runner'
import type { SettingsStore } from '../../../src/main/domains/settings/settings-store'

interface Setup {
  ctx: AppContext
  store: { close: Mock }
  readStore: { close: Mock }
  runner: { shutdown: Mock; status: Mock }
  settings: { clearAppliedHash: Mock }
  clearTranscripts: Mock
  deleteFiles: Mock
  relaunch: Mock
  log: Mock
  createRunner: Mock
}

function setup(over: { running?: boolean; deleteFiles?: () => void } = {}): Setup {
  const store = { close: vi.fn() }
  const readStore = { close: vi.fn() }
  const runner = {
    shutdown: vi.fn(async () => {}),
    status: vi.fn(() => ({ state: over.running ? 'running' : 'idle' }))
  }
  const settings = { clearAppliedHash: vi.fn() }
  const clearTranscripts = vi.fn()
  const deleteFiles = vi.fn(over.deleteFiles ?? (() => {}))
  const relaunch = vi.fn()
  const log = vi.fn()
  const createRunner = vi.fn(() => runner as unknown as ImportRunner)
  const ctx = createAppContext({
    boot: {
      kind: 'ok',
      store: store as unknown as Database.Database,
      readStore: readStore as unknown as Database.Database
    },
    settings: settings as unknown as SettingsStore,
    createRunner,
    clearTranscripts,
    deleteFiles,
    relaunch,
    log
  })
  return {
    ctx,
    store,
    readStore,
    runner,
    settings,
    clearTranscripts,
    deleteFiles,
    relaunch,
    log,
    createRunner
  }
}

const order = (m: Mock): number => m.mock.invocationCallOrder[0]!

describe('createAppContext', () => {
  it('exposes the booted connections and the created runner', () => {
    const s = setup()
    expect(s.ctx.db).toBe(s.store)
    expect(s.ctx.readDb).toBe(s.readStore)
    expect(s.ctx.runner).toBe(s.runner)
  })

  it('is not resetting at first, and is once reset() starts', async () => {
    const s = setup()
    let during: boolean | undefined
    s.runner.shutdown.mockImplementation(async () => {
      during = s.ctx.isResetting()
    })
    expect(s.ctx.isResetting()).toBe(false)
    await s.ctx.reset()
    expect(during).toBe(true)
  })

  it('reset: stops the runner, closes read then main, deletes, clears the hash, relaunches', async () => {
    const s = setup()
    const { reset } = s.ctx // works when passed around unbound
    await expect(reset()).resolves.toEqual({ ok: true })
    expect(s.runner.shutdown).toHaveBeenCalledWith(5000)
    expect(s.clearTranscripts).toHaveBeenCalledTimes(1)
    expect(s.readStore.close).toHaveBeenCalledTimes(1)
    expect(s.store.close).toHaveBeenCalledTimes(1)
    expect(order(s.readStore.close)).toBeLessThan(order(s.store.close))
    expect(order(s.clearTranscripts)).toBeLessThan(order(s.readStore.close))
    expect(order(s.store.close)).toBeLessThan(order(s.deleteFiles))
    expect(order(s.deleteFiles)).toBeLessThan(order(s.settings.clearAppliedHash))
    expect(order(s.settings.clearAppliedHash)).toBeLessThan(order(s.relaunch))
  })

  it('reset: a sync that will not stop aborts, clears the flag and closes nothing', async () => {
    const s = setup({ running: true })
    await expect(s.ctx.reset()).resolves.toEqual({ ok: false, code: 'sync_still_running' })
    expect(s.ctx.isResetting()).toBe(false)
    expect(s.store.close).not.toHaveBeenCalled()
    expect(s.readStore.close).not.toHaveBeenCalled()
    expect(s.deleteFiles).not.toHaveBeenCalled()
    expect(s.relaunch).not.toHaveBeenCalled()
  })

  it('reset: a delete failure keeps the flag on, logs the code and does not relaunch', async () => {
    const s = setup({
      deleteFiles: () => {
        throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      }
    })
    await expect(s.ctx.reset()).resolves.toEqual({ ok: false, code: 'delete_failed' })
    expect(s.ctx.isResetting()).toBe(true)
    expect(s.log).toHaveBeenCalledWith('reset.delete_failed', 'EBUSY')
    expect(s.settings.clearAppliedHash).not.toHaveBeenCalled()
    expect(s.relaunch).not.toHaveBeenCalled()
  })

  it('closeHandles is idempotent', () => {
    const s = setup()
    s.ctx.closeHandles()
    s.ctx.closeHandles()
    expect(s.readStore.close).toHaveBeenCalledTimes(1)
    expect(s.store.close).toHaveBeenCalledTimes(1)
    expect(order(s.readStore.close)).toBeLessThan(order(s.store.close))
  })

  it('closeHandles after a reset closes nothing again', async () => {
    const s = setup()
    await s.ctx.reset()
    s.ctx.closeHandles({ ignoreErrors: true })
    expect(s.readStore.close).toHaveBeenCalledTimes(1)
    expect(s.store.close).toHaveBeenCalledTimes(1)
  })

  it('closeHandles({ ignoreErrors }) still closes the main connection when the read one throws', () => {
    const s = setup()
    s.readStore.close.mockImplementation(() => {
      throw new Error('boom')
    })
    expect(() => s.ctx.closeHandles({ ignoreErrors: true })).not.toThrow()
    expect(s.store.close).toHaveBeenCalledTimes(1)
    s.ctx.closeHandles() // both references were cleared, so nothing is closed again
    expect(s.readStore.close).toHaveBeenCalledTimes(1)
  })

  it('closeHandles without the option rethrows a close error', () => {
    const s = setup()
    s.readStore.close.mockImplementation(() => {
      throw new Error('boom')
    })
    expect(() => s.ctx.closeHandles()).toThrow('boom')
  })

  it('shutdownRunner passes the timeout to the runner', async () => {
    const s = setup()
    await s.ctx.shutdownRunner(1000)
    expect(s.runner.shutdown).toHaveBeenCalledWith(1000)
  })

  it('creates the runner with an isResetting that follows the state', async () => {
    const s = setup()
    const isResetting = s.createRunner.mock.calls[0]![0] as () => boolean
    expect(isResetting()).toBe(false)
    let during: boolean | undefined
    s.runner.shutdown.mockImplementation(async () => {
      during = isResetting()
    })
    await s.ctx.reset()
    expect(during).toBe(true)
    expect(isResetting()).toBe(true)
  })
})
