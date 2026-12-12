export const sourcesChannels = {
  sourcesDefault: 'sources:default',
  sourcesList: 'sources:list',
  sourcesBrowse: 'sources:browse',
  sourcesAdd: 'sources:add',
  sourcesRemove: 'sources:remove',
  sourcesCompleteSetup: 'sources:completeSetup'
} as const

export type SourceValidationCode =
  'ok' | 'empty' | 'duplicate' | 'nested' | 'not_found' | 'no_history'

export interface SourceInfo {
  id: string
  path: string
  /** Recorded once when the source was confirmed. */
  status: 'found' | 'no_history' | 'not_found'
  sessionFiles: number
  lastSyncedAt: string | null
}

export type SourcesListResult =
  { ok: true; sources: SourceInfo[] } | { ok: false; error: 'no_consent' }

export type SourceAddResult =
  | { ok: true; id: string; path: string; code: SourceValidationCode }
  | { ok: false; code: SourceValidationCode | 'invalid_input' }

export type SourceRemoveResult = { ok: true } | { ok: false; code: 'invalid_input' | 'not_found' }

export type SourceCompleteSetupResult =
  | { ok: true; started: boolean }
  | {
      ok: false
      code: SourceValidationCode | 'invalid_input' | 'no_consent' | 'already_setup'
    }

export interface SourcesApi {
  sources: {
    default: () => Promise<{ path: string }>
    list: () => Promise<SourcesListResult>
    browse: () => Promise<{ path: string | null }>
    add: (path: string) => Promise<SourceAddResult>
    remove: (id: string) => Promise<SourceRemoveResult>
    completeSetup: (path: string) => Promise<SourceCompleteSetupResult>
  }
}
