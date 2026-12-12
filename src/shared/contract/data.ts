export const dataChannels = {
  dataSummary: 'data:summary',
  retentionGet: 'retention:get',
  retentionPreview: 'retention:preview',
  retentionSave: 'retention:save'
} as const

/** Numbers and ISO timestamps only: no paths, titles or message text. */
export interface DataSummary {
  dbSizeBytes: number
  sessions: number
  messages: number
  /** Sessions with labels or notes the user saved (title, project, task, task types, tags, rating, note). */
  labelledSessions: number
  sessionsWithUnpricedUsage: number
  sessionsWithoutActivityTime: number
  oldestActivity: string | null
  newestActivity: string | null
}

export type DataSummaryResult = { ok: true; data: DataSummary } | { ok: false; error: 'no_consent' }

/** null = Forever. */
export interface RetentionSetting {
  days: number | null
}

export type RetentionDirection = 'shorter' | 'longer' | 'same'

export type RetentionPreviewResult =
  | { ok: true; sessionsToDelete: number; direction: RetentionDirection }
  | { ok: false; code: 'invalid_days' }

export type RetentionSaveResult =
  | { ok: true; sessionsDeleted: number; direction: RetentionDirection }
  | { ok: false; code: 'invalid_days' | 'confirmation_required' | 'sync_running' }

export interface DataApi {
  data: {
    summary: () => Promise<DataSummaryResult>
  }
  retention: {
    get: () => Promise<RetentionSetting>
    preview: (days: number | null) => Promise<RetentionPreviewResult>
    save: (days: number | null, confirm?: string) => Promise<RetentionSaveResult>
  }
}
