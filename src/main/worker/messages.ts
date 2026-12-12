// Shared by the main process and the import worker. Types only.
import type { ImportProgress, ImportSummary } from '@main/domains/importer'
import type { EffectivePricing } from '@shared/pricing'

export interface ImportWorkerData {
  /** 'import' = sync; 'reprice' = recalculate all costs (no import, no retention). */
  job: 'import' | 'reprice'
  /** Effective prices snapshotted at start; null = no price list (costs stay unavailable). */
  pricing: EffectivePricing | null
  dbPath: string
  /** Resolved read folders, snapshotted by the runner at start. */
  sources: string[]
  /** Retention period in days at start; null = Forever. */
  retentionDays: number | null
  /** Int32Array over this buffer; a non-zero value at index 0 asks the worker to stop between batches. */
  cancelFlag: SharedArrayBuffer
  /** Same log file as main; absent means the worker does not write a file. */
  logFilePath?: string
  logLevel?: 'error' | 'warn' | 'info' | 'debug'
}

export type ImportWorkerMessage =
  | ({ type: 'progress' } & ImportProgress)
  | { type: 'done'; summary: ImportSummary }
  | { type: 'reprice_progress'; sessionsDone: number; sessionsTotal: number }
  | { type: 'reprice_done'; sessions: number; cancelled: boolean }
  | { type: 'error'; message: string }
