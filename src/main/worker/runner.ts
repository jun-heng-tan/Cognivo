// Runs the history import in a worker thread, only while consent is granted. No electron imports.
// The worker owns its own DB connection; this module only relays state and requests cancellation.
import { Worker } from 'node:worker_threads'
import type { ImportRunStatus, ImportStartResult } from '@shared/ipc-contract'

/** What the runner knows; the settings-derived sourcesChangedSinceSync is added by the IPC handler. */
export type RunnerStatus = Omit<ImportRunStatus, 'sourcesChangedSinceSync'>
import type { ScopedLogger } from '@main/logging/logger'
import { code } from '@shared/log-types'
import type { ImportSummary } from '@main/domains/importer'
import type { EffectivePricing } from '@shared/pricing'
import type { SettingsStore, SourceSetting } from '@main/domains/settings/settings-store'
import { resolveSourceRoot } from '@main/domains/sources'
import type { ImportWorkerData, ImportWorkerMessage } from './messages'

/** The subset of worker_threads.Worker the runner uses (so tests can inject a fake). */
export interface WorkerLike {
  on(event: 'message', cb: (msg: ImportWorkerMessage) => void): unknown
  on(event: 'error', cb: (err: Error) => void): unknown
  on(event: 'exit', cb: (code: number) => void): unknown
  terminate(): Promise<unknown>
}
export type CreateWorker = (data: ImportWorkerData) => WorkerLike

/** Default factory: spawns the real worker bundle at `workerPath`. */
export function createNodeWorkerFactory(workerPath: string): CreateWorker {
  return (data) => new Worker(workerPath, { workerData: data }) as unknown as WorkerLike
}

export interface ImportRunnerDeps {
  /** Database file the worker opens its own connection to. */
  dbPath: string
  settings: Pick<SettingsStore, 'getConsentState'> &
    Partial<
      Pick<
        SettingsStore,
        | 'getLastSyncedAt'
        | 'setLastSyncedAt'
        | 'getSources'
        | 'setSources'
        | 'setSourcesChangedSinceSync'
      >
    >
  /** Resolved READ folders. Called at each start(); the run uses that snapshot. */
  getSources: () => string[]
  /** Retention days, read at each start(); null (default) = Forever. */
  getRetentionDays?: () => number | null
  /** True while the database is being deleted; start() then refuses. */
  isResetting?: () => boolean
  /** Effective prices and their hash; called at each start and snapshotted. null = costs unavailable. */
  getPricing?: () => { pricing: EffectivePricing; hash: string } | null
  /** Called after a successful import with the hash of the prices that import used. */
  onPricedImport?: (hash: string) => void
  /** Called after a finished recalculation with the snapshot hash and the finish time. */
  onRecalculated?: (hash: string, finishedAtIso: string) => void
  /** Defaults to the real worker at `workerPath`. */
  createWorker?: CreateWorker
  workerPath?: string
  onStatus?: (status: RunnerStatus) => void
  /** Logger for import.* events; counts and codes only. */
  log?: ScopedLogger
  /** Passed to the worker so it can write to the same log file. */
  logFilePath?: string
  logLevel?: 'error' | 'warn' | 'info' | 'debug'
}

export type StartRecalculateResult =
  { ok: true } | { ok: false; code: 'no_consent' | 'busy' | 'resetting' | 'no_pricing' }

export interface ImportRunner {
  start: () => ImportStartResult
  /** Re-prices every stored message in a worker. Shares the lock with start(). */
  startRecalculate: () => StartRecalculateResult
  status: () => RunnerStatus
  /** Asks a running import to stop between batches. Progress is checkpointed, so a later run resumes. */
  cancel: () => void
  /** Resolves when the current run (if any) has finished and its worker has exited. */
  whenIdle: () => Promise<void>
  /** Cancels and waits up to `timeoutMs` for the worker to exit, then terminates it. */
  shutdown: (timeoutMs?: number) => Promise<void>
}

const IDLE: Omit<RunnerStatus, 'lastSyncedAt'> = {
  state: 'idle',
  job: 'sync',
  recalc: null,
  progress: null,
  summary: null,
  error: null
}
type Run = Omit<RunnerStatus, 'lastSyncedAt'>
type RunInput = Omit<Run, 'job' | 'recalc'> & Partial<Pick<Run, 'job' | 'recalc'>>

function counts(s: ImportSummary): NonNullable<RunnerStatus['summary']> {
  return {
    filesSeen: s.filesSeen,
    filesImported: s.filesImported,
    filesSkipped: s.filesSkipped,
    filesFailed: s.filesFailed,
    filesExcluded: s.filesExcluded,
    sessions: s.sessionsUpserted,
    apiMessages: s.apiMessagesUpserted,
    toolEvents: s.toolEventsUpserted,
    turns: s.turnsUpserted,
    errorLines: s.errorLineCount,
    durationMs: s.durationMs
  }
}

export function createImportRunner(deps: ImportRunnerDeps): ImportRunner {
  const log = deps.log
  const createWorker =
    deps.createWorker ?? (deps.workerPath ? createNodeWorkerFactory(deps.workerPath) : undefined)
  let current: Run = IDLE
  let lastSyncedAt: string | null = null
  try {
    lastSyncedAt = deps.settings.getLastSyncedAt?.() ?? null
  } catch {
    lastSyncedAt = null
  }
  let running: Promise<void> = Promise.resolve()
  let active: { worker: WorkerLike; flag: Int32Array } | null = null

  const set = (next: RunInput): void => {
    current = { job: 'sync', recalc: null, ...next }
    deps.onStatus?.({ ...current, lastSyncedAt })
  }

  const consentOk = (): boolean => {
    try {
      return deps.settings.getConsentState().status === 'granted' // 'outdated' does not sync
    } catch {
      return false
    }
  }

  /** Per-source lastSyncedAt; clears the "changed since sync" flag only if the list is unchanged since start. */
  const stampSources = (runSources: string[], snapshot: SourceSetting[], iso: string): void => {
    try {
      if (!deps.settings.getSources || !deps.settings.setSources) return
      const ran = new Set(runSources)
      const now = deps.settings.getSources()
      const inRun = (path: string): boolean => ran.has(resolveSourceRoot(path).root)
      const stamp = new Set(snapshot.filter((x) => inRun(x.path)).map((x) => x.path))
      deps.settings.setSources(
        now.map((x) => (stamp.has(x.path) ? { ...x, lastSyncedAt: iso } : x))
      )
      const same =
        now.length === snapshot.length &&
        now.every((x, i) => x.id === snapshot[i].id && x.path === snapshot[i].path)
      if (same) deps.settings.setSourcesChangedSinceSync?.(false)
    } catch (err) {
      log?.warn('import.source_synced_persist_failed')
      void err
    }
  }

  const snapshotPricing = (): { pricing: EffectivePricing; hash: string } | null => {
    try {
      return deps.getPricing?.() ?? null
    } catch {
      return null
    }
  }

  const cancel = (): void => {
    if (active) Atomics.store(active.flag, 0, 1)
  }

  return {
    status: () => ({ ...current, lastSyncedAt }),
    whenIdle: () => running,
    cancel,
    shutdown: async (timeoutMs = 3000) => {
      if (!active) return
      const w = active.worker
      cancel()
      let timer: ReturnType<typeof setTimeout> | undefined
      const timedOut = new Promise<boolean>((r) => {
        timer = setTimeout(() => r(true), timeoutMs)
      })
      const hitTimeout = await Promise.race([running.then(() => false), timedOut])
      clearTimeout(timer)
      if (hitTimeout) await w.terminate()
    },
    start: () => {
      if (deps.isResetting?.()) return { started: false, reason: 'already_running' }
      if (!consentOk()) return { started: false, reason: 'no_consent' }
      if (active) return { started: false, reason: 'already_running' }
      let sources: string[]
      try {
        sources = [...deps.getSources()]
      } catch {
        sources = []
      }
      if (sources.length === 0) {
        set({ ...IDLE })
        return { started: false, reason: 'no_sources' }
      }
      // Settings list at start, to decide afterwards which sources to stamp and whether the flag can clear.
      let settingsSnapshot: SourceSetting[] = []
      try {
        settingsSnapshot = deps.settings.getSources?.().map((x) => ({ ...x })) ?? []
      } catch {
        settingsSnapshot = []
      }
      if (!createWorker) {
        log?.error('import.error', undefined, { reason: code('no_worker') })
        set({ state: 'error', progress: null, summary: null, error: 'Import worker unavailable' })
        return { started: true }
      }
      let retentionDays: number | null
      try {
        retentionDays = deps.getRetentionDays?.() ?? null
      } catch {
        retentionDays = null
      }
      const priced = snapshotPricing()
      const flag = new Int32Array(new SharedArrayBuffer(4))
      let worker: WorkerLike
      try {
        worker = createWorker({
          job: 'import',
          pricing: priced?.pricing ?? null,
          dbPath: deps.dbPath,
          sources,
          retentionDays,
          cancelFlag: flag.buffer as SharedArrayBuffer,
          logFilePath: deps.logFilePath,
          logLevel: deps.logLevel
        })
      } catch (err) {
        log?.error('import.error', err, { reason: code('spawn_failed') })
        set({
          state: 'error',
          progress: null,
          summary: null,
          error: err instanceof Error ? err.message : 'Import failed'
        })
        return { started: true }
      }
      active = { worker, flag }
      log?.info('import.start')
      set({ state: 'running', progress: null, summary: null, error: null })

      running = new Promise<void>((resolve) => {
        let settled = false
        const finish = (next: RunInput): void => {
          if (settled) return
          settled = true
          if (next.state === 'done') {
            lastSyncedAt = new Date().toISOString()
            try {
              deps.settings.setLastSyncedAt?.(lastSyncedAt)
            } catch (err) {
              log?.warn('import.last_synced_persist_failed')
              void err
            }
            stampSources(sources, settingsSnapshot, lastSyncedAt)
            if (priced) {
              try {
                deps.onPricedImport?.(priced.hash)
              } catch (err) {
                log?.warn('import.priced_persist_failed')
                void err
              }
            }
          }
          set(next)
        }
        worker.on('message', (msg) => {
          if (msg.type === 'progress') {
            const p = {
              filesDone: msg.filesDone,
              filesTotal: msg.filesTotal,
              bytesDone: msg.bytesDone,
              bytesTotal: msg.bytesTotal
            }
            log?.debug('import.progress', { files_done: p.filesDone, files_total: p.filesTotal })
            if (!settled) set({ ...current, state: 'running', progress: p })
            if (!consentOk()) cancel() // consent revoked while running
          } else if (msg.type === 'done') {
            const s = msg.summary
            const skippedTotal = Object.values(s.linesSkipped).reduce((a, b) => a + b, 0)
            const f = {
              files_seen: s.filesSeen,
              files_imported: s.filesImported,
              files_failed: s.filesFailed,
              sessions: s.sessionsUpserted,
              error_lines: s.errorLineCount,
              skipped_total: skippedTotal,
              durationMs: s.durationMs
            }
            if (s.cancelled) log?.info('import.cancelled', f)
            else log?.info('import.done', f)
            finish({
              state: msg.summary.cancelled ? 'cancelled' : 'done',
              progress: current.progress,
              summary: counts(msg.summary),
              error: null
            })
          } else if (msg.type === 'error') {
            log?.error('import.error', undefined, { reason: code('worker_reported') })
            finish({
              state: 'error',
              progress: current.progress,
              summary: null,
              error: msg.message
            })
          }
        })
        worker.on('error', (err) => {
          log?.error('import.error', err, { reason: code('worker_error') })
          finish({
            state: 'error',
            progress: current.progress,
            summary: null,
            error: err.message || 'Import failed'
          })
        })
        worker.on('exit', (exitCode) => {
          if (!settled)
            log?.error('import.error', undefined, {
              reason: code('worker_exit'),
              exit_code: exitCode
            })
          finish({
            state: 'error',
            progress: current.progress,
            summary: null,
            error: `Import worker stopped unexpectedly (code ${exitCode})`
          })
          active = null
          resolve()
        })
      })
      return { started: true }
    },
    startRecalculate: () => {
      if (deps.isResetting?.()) return { ok: false, code: 'resetting' }
      if (!consentOk()) return { ok: false, code: 'no_consent' }
      if (active) return { ok: false, code: 'busy' }
      const priced = snapshotPricing()
      if (!priced) return { ok: false, code: 'no_pricing' }
      const fail = (message: string): StartRecalculateResult => {
        set({
          state: 'error',
          job: 'recalculate',
          recalc: null,
          progress: null,
          summary: null,
          error: message
        })
        return { ok: true }
      }
      if (!createWorker) {
        log?.error('recalc.error', undefined, { reason: code('no_worker') })
        return fail('Import worker unavailable')
      }
      const flag = new Int32Array(new SharedArrayBuffer(4))
      let worker: WorkerLike
      try {
        worker = createWorker({
          job: 'reprice',
          pricing: priced.pricing,
          dbPath: deps.dbPath,
          sources: [],
          retentionDays: null,
          cancelFlag: flag.buffer as SharedArrayBuffer,
          logFilePath: deps.logFilePath,
          logLevel: deps.logLevel
        })
      } catch (err) {
        log?.error('recalc.error', err, { reason: code('spawn_failed') })
        return fail(err instanceof Error ? err.message : 'Recalculation failed')
      }
      active = { worker, flag }
      log?.info('recalc.start')
      const running0 = { sessionsDone: 0, sessionsTotal: 0 }
      set({
        state: 'running',
        job: 'recalculate',
        recalc: running0,
        progress: null,
        summary: null,
        error: null
      })
      running = new Promise<void>((resolve) => {
        let settled = false
        const finish = (state: Run['state'], error: string | null): void => {
          if (settled) return
          settled = true
          set({
            state,
            job: 'recalculate',
            recalc: current.recalc,
            progress: null,
            summary: null,
            error
          })
        }
        worker.on('message', (msg) => {
          if (msg.type === 'reprice_progress') {
            if (!settled)
              set({
                state: 'running',
                job: 'recalculate',
                recalc: { sessionsDone: msg.sessionsDone, sessionsTotal: msg.sessionsTotal },
                progress: null,
                summary: null,
                error: null
              })
            if (!consentOk()) cancel()
          } else if (msg.type === 'reprice_done') {
            if (settled) return
            log?.info(msg.cancelled ? 'recalc.cancelled' : 'recalc.done', {
              sessions: msg.sessions
            })
            if (!msg.cancelled) {
              try {
                deps.onRecalculated?.(priced.hash, new Date().toISOString())
              } catch (err) {
                log?.warn('recalc.persist_failed')
                void err
              }
            }
            finish(msg.cancelled ? 'cancelled' : 'done', null)
          } else if (msg.type === 'error') {
            log?.error('recalc.error', undefined, { reason: code('worker_reported') })
            finish('error', msg.message)
          }
        })
        worker.on('error', (err) => {
          log?.error('recalc.error', err, { reason: code('worker_error') })
          finish('error', err.message || 'Recalculation failed')
        })
        worker.on('exit', (exitCode) => {
          if (!settled)
            log?.error('recalc.error', undefined, {
              reason: code('worker_exit'),
              exit_code: exitCode
            })
          finish('error', `Import worker stopped unexpectedly (code ${exitCode})`)
          active = null
          resolve()
        })
      })
      return { ok: true }
    }
  }
}
