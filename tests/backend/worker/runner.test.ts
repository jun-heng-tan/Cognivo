import { EventEmitter } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createImportRunner, type WorkerLike } from '../../../src/main/worker/runner'
import { handleImportStart, handleImportStatus } from '../../../src/main/ipc/import'
import {
  createSettingsStore,
  type SettingsStore
} from '../../../src/main/domains/settings/settings-store'
import type { ImportSummary } from '../../../src/main/domains/importer'
import type { ImportWorkerData, ImportWorkerMessage } from '../../../src/main/worker/messages'

class FakeWorker extends EventEmitter {
  terminated = false
  constructor(readonly data: ImportWorkerData) {
    super()
  }
  get cancelled(): boolean {
    return Atomics.load(new Int32Array(this.data.cancelFlag), 0) !== 0
  }
  send(msg: ImportWorkerMessage): void {
    this.emit('message', msg)
  }
  terminate(): Promise<number> {
    this.terminated = true
    this.emit('exit', 1)
    return Promise.resolve(1)
  }
}

const summary = (over: Partial<ImportSummary> = {}): ImportSummary => ({
  filesSeen: 2,
  filesImported: 2,
  filesSkipped: 0,
  filesFailed: 0,
  filesExcluded: 0,
  filesUntestedVersion: 0,
  recordsParsed: 10,
  linesSkipped: {},
  errorLineCount: 0,
  errors: [{ file: '/secret/path.jsonl', line: 1, offset: 0, reason: 'x' }],
  sessionsUpserted: 2,
  apiMessagesUpserted: 3,
  toolEventsUpserted: 4,
  turnsUpserted: 5,
  turnDurationsUnlinked: 0,
  durationMs: 7,
  cancelled: false,
  touchedSessionIds: [],
  ...over
})

let dir: string
let settings: SettingsStore
let workers: FakeWorker[]

const make = (): ReturnType<typeof createImportRunner> =>
  createImportRunner({
    dbPath: join(dir, 'app.db'),
    settings,
    getSources: () => [join(dir, 'projects')],
    createWorker: (data) => {
      const w = new FakeWorker(data)
      workers.push(w)
      return w as unknown as WorkerLike
    }
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'runner-'))
  settings = createSettingsStore(join(dir, 'settings.json'))
  workers = []
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('import runner', () => {
  it('refuses without consent and creates no worker', () => {
    const r = make()
    expect(r.start()).toEqual({ started: false, reason: 'no_consent' })
    expect(r.status().state).toBe('idle')
    expect(workers).toHaveLength(0)
  })

  it('relays progress, then done with counts only', async () => {
    settings.grantConsent()
    const r = make()
    expect(handleImportStart(r)).toEqual({ started: true })
    expect(handleImportStatus(r, settings).state).toBe('running')
    expect(workers[0].data.sources).toEqual([join(dir, 'projects')])
    workers[0].send({ type: 'progress', filesDone: 1, filesTotal: 2, bytesDone: 5, bytesTotal: 10 })
    expect(r.status().progress).toEqual({
      filesDone: 1,
      filesTotal: 2,
      bytesDone: 5,
      bytesTotal: 10
    })
    workers[0].send({ type: 'done', summary: summary() })
    workers[0].emit('exit', 0)
    await r.whenIdle()
    const s = r.status()
    expect(s.state).toBe('done')
    expect(s.summary?.sessions).toBe(2)
    expect(JSON.stringify(s)).not.toContain('/secret')
  })

  it('logs only counts and codes (no content fields)', async () => {
    settings.grantConsent()
    const calls: { event: string; fields?: Record<string, unknown>; err?: unknown }[] = []
    const rec = (event: string, a?: unknown, b?: unknown): void => {
      calls.push({ event, fields: (b ?? a) as Record<string, unknown> | undefined })
    }
    const log = { error: rec, warn: rec, info: rec, debug: rec } as never
    const w: FakeWorker[] = []
    const r = createImportRunner({
      dbPath: join(dir, 'app.db'),
      settings,
      getSources: () => [join(dir, 'projects')],
      log,
      createWorker: (data) => {
        const x = new FakeWorker(data)
        w.push(x)
        return x as unknown as WorkerLike
      }
    })
    r.start()
    w[0].send({ type: 'progress', filesDone: 1, filesTotal: 2, bytesDone: 5, bytesTotal: 10 })
    w[0].send({ type: 'done', summary: summary({ linesSkipped: { a: 2, b: 3 } }) })
    w[0].emit('exit', 0)
    await r.whenIdle()
    expect(calls.map((c) => c.event)).toEqual(['import.start', 'import.progress', 'import.done'])
    expect(calls[2].fields).toMatchObject({ skipped_total: 5, durationMs: 7 })
    for (const c of calls)
      for (const v of Object.values(c.fields ?? {})) {
        expect(['number', 'boolean']).toContain(typeof v)
      }
    expect(JSON.stringify(calls)).not.toContain('secret')
  })

  it('rejects a second start while running', async () => {
    settings.grantConsent()
    const r = make()
    r.start()
    expect(r.start()).toEqual({ started: false, reason: 'already_running' })
    expect(workers).toHaveLength(1)
    workers[0].send({ type: 'done', summary: summary() })
    workers[0].emit('exit', 0)
    await r.whenIdle()
    expect(r.start()).toEqual({ started: true })
  })

  it('sets the cancel flag when consent is revoked mid-run and reports cancelled', async () => {
    settings.grantConsent()
    const r = make()
    r.start()
    expect(workers[0].cancelled).toBe(false)
    settings.revokeConsent()
    workers[0].send({ type: 'progress', filesDone: 0, filesTotal: 2, bytesDone: 1, bytesTotal: 10 })
    expect(workers[0].cancelled).toBe(true)
    workers[0].send({ type: 'done', summary: summary({ cancelled: true }) })
    workers[0].emit('exit', 0)
    await r.whenIdle()
    expect(r.status().state).toBe('cancelled')
    expect(r.start()).toEqual({ started: false, reason: 'no_consent' })
  })

  it('cancel() sets the flag', () => {
    settings.grantConsent()
    const r = make()
    r.start()
    r.cancel()
    expect(workers[0].cancelled).toBe(true)
  })

  it('maps a worker error message to state error, message only', async () => {
    settings.grantConsent()
    const r = make()
    r.start()
    workers[0].send({ type: 'error', message: 'boom' })
    workers[0].emit('exit', 0)
    await r.whenIdle()
    expect(r.status()).toMatchObject({ state: 'error', error: 'boom', summary: null })
  })

  it('maps a crash or unexpected exit to state error', async () => {
    settings.grantConsent()
    const r = make()
    r.start()
    workers[0].emit('error', new Error('worker crashed'))
    workers[0].emit('exit', 1)
    await r.whenIdle()
    expect(r.status()).toMatchObject({ state: 'error', error: 'worker crashed' })

    r.start()
    workers[1].emit('exit', 3)
    await r.whenIdle()
    expect(r.status().error).toContain('code 3')
  })

  it('shutdown cancels, then terminates a worker that does not exit in time', async () => {
    settings.grantConsent()
    const r = make()
    r.start()
    vi.useFakeTimers()
    const p = r.shutdown(50)
    await vi.advanceTimersByTimeAsync(60)
    await p
    vi.useRealTimers()
    expect(workers[0].cancelled).toBe(true)
    expect(workers[0].terminated).toBe(true)
  })

  describe('recalculate', () => {
    const PRICED = { pricing: { models: [] } as never, hash: 'sha256:snap' }
    const mk = (over: Partial<Parameters<typeof createImportRunner>[0]> = {}) =>
      createImportRunner({
        dbPath: join(dir, 'app.db'),
        settings,
        getSources: () => [join(dir, 'projects')],
        getPricing: () => PRICED,
        createWorker: (data) => {
          const w = new FakeWorker(data)
          workers.push(w)
          return w as unknown as WorkerLike
        },
        ...over
      })

    it('refuses without consent, without pricing and while resetting', () => {
      const r = mk()
      expect(r.startRecalculate()).toEqual({ ok: false, code: 'no_consent' })
      settings.grantConsent()
      expect(mk({ getPricing: () => null }).startRecalculate()).toEqual({
        ok: false,
        code: 'no_pricing'
      })
      expect(mk({ isResetting: () => true }).startRecalculate()).toEqual({
        ok: false,
        code: 'resetting'
      })
      expect(workers).toHaveLength(0)
    })

    it('is busy during a sync and start() is refused during a recalculation', async () => {
      settings.grantConsent()
      const r = mk()
      r.start()
      expect(r.startRecalculate()).toEqual({ ok: false, code: 'busy' })
      workers[0].send({ type: 'done', summary: summary() })
      workers[0].emit('exit', 0)
      await r.whenIdle()
      expect(r.startRecalculate()).toEqual({ ok: true })
      expect(workers[1].data).toMatchObject({ job: 'reprice', pricing: PRICED.pricing })
      expect(r.start()).toEqual({ started: false, reason: 'already_running' })
      expect(r.startRecalculate()).toEqual({ ok: false, code: 'busy' })
    })

    it('reports progress and calls onRecalculated with the snapshot hash; lastSyncedAt is untouched', async () => {
      settings.grantConsent()
      const done: [string, string][] = []
      let hash = PRICED.hash
      const r = mk({
        getPricing: () => ({ ...PRICED, hash }),
        onRecalculated: (h, t) => done.push([h, t])
      })
      expect(r.startRecalculate()).toEqual({ ok: true })
      hash = 'sha256:changed-later'
      expect(r.status()).toMatchObject({ state: 'running', job: 'recalculate' })
      workers[0].send({ type: 'reprice_progress', sessionsDone: 2, sessionsTotal: 5 })
      expect(r.status().recalc).toEqual({ sessionsDone: 2, sessionsTotal: 5 })
      workers[0].send({ type: 'reprice_done', sessions: 5, cancelled: false })
      workers[0].emit('exit', 0)
      await r.whenIdle()
      expect(r.status()).toMatchObject({ state: 'done', job: 'recalculate', lastSyncedAt: null })
      expect(done).toHaveLength(1)
      expect(done[0][0]).toBe('sha256:snap')
    })

    it('does not call onRecalculated when cancelled or failed', async () => {
      settings.grantConsent()
      let n = 0
      const r = mk({ onRecalculated: () => n++ })
      r.startRecalculate()
      workers[0].send({ type: 'reprice_done', sessions: 1, cancelled: true })
      workers[0].emit('exit', 0)
      await r.whenIdle()
      expect(r.status().state).toBe('cancelled')
      r.startRecalculate()
      workers[1].send({ type: 'error', message: 'boom' })
      workers[1].emit('exit', 0)
      await r.whenIdle()
      expect(r.status()).toMatchObject({ state: 'error', error: 'boom' })
      expect(n).toBe(0)
    })

    it('start() passes the pricing snapshot and calls onPricedImport after a successful import', async () => {
      settings.grantConsent()
      const hashes: string[] = []
      const r = mk({ onPricedImport: (h) => hashes.push(h) })
      r.start()
      expect(workers[0].data).toMatchObject({ job: 'import', pricing: PRICED.pricing })
      workers[0].send({ type: 'done', summary: summary({ cancelled: true }) })
      workers[0].emit('exit', 0)
      await r.whenIdle()
      expect(hashes).toEqual([])
      r.start()
      workers[1].send({ type: 'done', summary: summary() })
      workers[1].emit('exit', 0)
      await r.whenIdle()
      expect(hashes).toEqual(['sha256:snap'])
    })
  })

  describe('sources', () => {
    const mk = (getSources: () => string[]): ReturnType<typeof createImportRunner> =>
      createImportRunner({
        dbPath: join(dir, 'app.db'),
        settings,
        getSources,
        createWorker: (data) => {
          const w = new FakeWorker(data)
          workers.push(w)
          return w as unknown as WorkerLike
        }
      })
    const finish = async (r: ReturnType<typeof createImportRunner>): Promise<void> => {
      workers.at(-1)!.send({ type: 'done', summary: summary() })
      workers.at(-1)!.emit('exit', 0)
      await r.whenIdle()
    }

    it('does not start a worker when there are no sources', () => {
      settings.grantConsent()
      const r = mk(() => [])
      expect(r.start()).toEqual({ started: false, reason: 'no_sources' })
      expect(r.status().state).toBe('idle')
      expect(workers).toHaveLength(0)
    })

    it('uses the snapshot taken at start; later changes affect only the next run', async () => {
      settings.grantConsent()
      let list = [join(dir, 'a')]
      const r = mk(() => list)
      r.start()
      list = [join(dir, 'b'), join(dir, 'c')]
      expect(workers[0].data.sources).toEqual([join(dir, 'a')])
      await finish(r)
      r.start()
      expect(workers[1].data.sources).toEqual([join(dir, 'b'), join(dir, 'c')])
    })

    let A = ''
    let B = ''
    const seed = (): void => {
      A = join(dir, 'a', 'projects')
      B = join(dir, 'b', 'projects')
      mkdirSync(A, { recursive: true })
      mkdirSync(B, { recursive: true })
      settings.grantConsent()
      settings.setSources([
        { id: 'a', path: A, lastSyncedAt: null },
        { id: 'b', path: B, lastSyncedAt: '2020-01-01T00:00:00.000Z' }
      ])
      settings.setSourcesChangedSinceSync(true)
    }

    it('stamps each snapshot source on done and clears the flag when the list is unchanged', async () => {
      seed()
      const r = mk(() => [A, B])
      r.start()
      await finish(r)
      const got = settings.getSources()
      const at = r.status().lastSyncedAt
      expect(at).not.toBeNull()
      expect(got.map((x) => x.lastSyncedAt)).toEqual([at, at])
      expect(got.map((x) => x.id)).toEqual(['a', 'b'])
      expect(settings.getSourcesChangedSinceSync()).toBe(false)
    })

    it('leaves the flag set when the list changed during the run, and does not stamp on cancel', async () => {
      seed()
      const r = mk(() => [A, B])
      r.start()
      settings.setSources([
        ...settings.getSources(),
        { id: 'c', path: join(dir, 'c', 'projects'), lastSyncedAt: null }
      ])
      await finish(r)
      const got = settings.getSources()
      expect(got[0].lastSyncedAt).toBe(r.status().lastSyncedAt)
      expect(got[2].lastSyncedAt).toBeNull()
      expect(settings.getSourcesChangedSinceSync()).toBe(true)

      settings.setSourcesChangedSinceSync(true)
      const before = settings.getSources()
      r.start()
      workers.at(-1)!.send({ type: 'done', summary: summary({ cancelled: true }) })
      workers.at(-1)!.emit('exit', 0)
      await r.whenIdle()
      expect(settings.getSources()).toEqual(before)
      expect(settings.getSourcesChangedSinceSync()).toBe(true)
    })
  })
})
