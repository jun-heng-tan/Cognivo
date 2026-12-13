// Worker-thread entry: runs the history import on its own SQLite connection. No electron imports.
// Messages out: progress (throttled), done (counts), error (message only, never content).
import { parentPort, workerData } from 'node:worker_threads'
import { logLinesSkipped, logUntestedVersion } from '@main/domains/importer/skip-log'
import { createLogger } from '@main/logging/logger'
import { importHistory } from '@main/domains/importer'
import { repriceAll } from '@main/domains/analysis/reprice'
import { recomputeStale } from '@main/domains/analysis/recompute-stale'
import { cutoffFor } from '@main/common/retention-cutoff'
import { applyRetention } from '@main/domains/retention'
import { openStore } from '@main/store/connection'
import { syncLabels } from '@main/domains/sessions/labels'
import { code as codeBrand } from '@shared/log-types'
import type { ImportWorkerData, ImportWorkerMessage } from './messages'

const PROGRESS_INTERVAL_MS = 200

function post(msg: ImportWorkerMessage): void {
  parentPort?.postMessage(msg)
}

function run(): void {
  const { job, pricing, dbPath, sources, retentionDays, cancelFlag, logFilePath, logLevel } =
    workerData as ImportWorkerData
  const logger = createLogger({ level: logLevel ?? 'info', filePath: logFilePath })
  const log = logger.child('worker')
  const importLog = logger.child('import')
  log.info('worker.start')
  const flag = new Int32Array(cancelFlag)
  let db: ReturnType<typeof openStore> | undefined
  // Runs after EVERY run (done, cancelled or failed): stale sessions are found by query, so nothing is lost.
  const recompute = (touched: string[] | null | undefined): void => {
    if (!db) return
    const t0 = Date.now()
    try {
      const r = recomputeStale(db, {
        touchedSessionIds: touched,
        pricing,
        now: new Date().toISOString()
      })
      log.info('analysis.done', {
        full: r.full ? 1 : 0,
        sessions: r.sessionsRecomputed,
        metrics_updated: r.metricsUpdated,
        rollup_updated: r.rollupUpdated,
        rows: r.rollupRows,
        duration_ms: Date.now() - t0
      })
    } catch (err) {
      // Sessions still lacking derived data are found by query, so the next run retries.
      log.error('analysis.error', err, { reason: codeBrand('recompute_failed') })
    }
  }
  // Runs after recompute on every path; counts only.
  const retain = (): void => {
    const cutoff = cutoffFor(retentionDays ?? null)
    if (!db || !cutoff) return
    try {
      const r = applyRetention(db, cutoff.iso)
      log.info('retention.applied', {
        sessions_deleted: r.sessionsDeleted,
        file_rows_deleted: r.fileRowsDeleted
      })
    } catch (err) {
      log.error('retention.error', err, { reason: codeBrand('retention_failed') })
    }
  }
  // Runs after retention on every path: default labels for new sessions, then names no session uses are removed.
  const labels = (): void => {
    if (!db) return
    try {
      const r = syncLabels(db)
      log.info('labels.synced', { created: r.created, pruned: r.pruned })
    } catch (err) {
      // Sessions without labels are found by query, so the next run retries.
      log.error('labels.error', err, { reason: codeBrand('labels_failed') })
    }
  }
  if (job === 'reprice') {
    try {
      db = openStore(dbPath)
      if (!pricing) throw new Error('No price list')
      let last = 0
      const r = repriceAll(db, pricing, {
        shouldCancel: () => Atomics.load(flag, 0) !== 0,
        onProgress: (done, total) => {
          const now = Date.now()
          if (done < total && now - last < PROGRESS_INTERVAL_MS) return
          last = now
          post({ type: 'reprice_progress', sessionsDone: done, sessionsTotal: total })
        }
      })
      log.info('reprice.done', { sessions: r.sessions, cancelled: r.cancelled ? 1 : 0 })
      post({ type: 'reprice_done', sessions: r.sessions, cancelled: r.cancelled })
    } catch (err) {
      log.error('reprice.error', err, { reason: codeBrand('reprice_failed') })
      post({ type: 'error', message: err instanceof Error ? err.message : 'Recalculation failed' })
    } finally {
      try {
        db?.close()
      } catch {
        /* ignore */
      }
    }
    return
  }
  try {
    db = openStore(dbPath)
    let last = 0
    const summary = importHistory(db, {
      sources,
      retentionDays: retentionDays ?? null,
      onSourceSkipped: (info) =>
        importLog.warn('import.source_skipped', {
          index: info.index,
          reason: codeBrand(info.code)
        }),
      onFileFailed: (info) => logger.fileFailed(info),
      shouldCancel: () => Atomics.load(flag, 0) !== 0,
      onProgress: (p) => {
        const now = Date.now()
        if (now - last < PROGRESS_INTERVAL_MS) return
        last = now
        post({ type: 'progress', ...p })
      }
    })
    logLinesSkipped(importLog, summary.linesSkipped)
    logUntestedVersion(importLog, summary.filesUntestedVersion)
    log.info('worker.done', {
      files: summary.filesSeen,
      failed: summary.filesFailed,
      durationMs: summary.durationMs
    })
    recompute(summary.touchedSessionIds)
    retain()
    labels()
    post({ type: 'done', summary })
  } catch (err) {
    log.error('worker.error', err)
    recompute([]) // repair pass: finished files of a failed import must not stay without derived data
    retain()
    labels()
    post({ type: 'error', message: err instanceof Error ? err.message : 'Import failed' })
  } finally {
    try {
      db?.close()
    } catch {
      /* ignore */
    }
  }
}

run()
