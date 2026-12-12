export const importChannels = {
  importStatus: 'import:status',
  importStart: 'import:start'
} as const

export interface ImportProgressInfo {
  filesDone: number
  filesTotal: number
  bytesDone: number
  bytesTotal: number
}

/** Counts only: no paths, no content. */
export interface ImportSummaryCounts {
  filesSeen: number
  filesImported: number
  filesSkipped: number
  filesFailed: number
  filesExcluded: number
  sessions: number
  apiMessages: number
  toolEvents: number
  turns: number
  errorLines: number
  durationMs: number
}

export interface ImportRunStatus {
  state: 'idle' | 'running' | 'done' | 'error' | 'cancelled'
  progress: ImportProgressInfo | null
  /** Which job the state describes; `progress` and `summary` belong to 'sync', `recalc` to 'recalculate'. */
  job: 'sync' | 'recalculate'
  /** Cost recalculation progress; null outside a recalculation. */
  recalc: { sessionsDone: number; sessionsTotal: number } | null
  summary: ImportSummaryCounts | null
  /** Message only. */
  error: string | null
  /** ISO time of the last import that finished with state 'done'; null if never. */
  lastSyncedAt: string | null
  /** True when sources changed (or consent was re-granted) since the last finished sync. */
  sourcesChangedSinceSync: boolean
}

export interface ImportStartResult {
  started: boolean
  reason?: 'no_consent' | 'already_running' | 'no_sources'
}

export interface ImportApi {
  import: {
    status: () => Promise<ImportRunStatus>
    start: () => Promise<ImportStartResult>
  }
}
