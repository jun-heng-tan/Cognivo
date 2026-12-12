import type { LABEL_KINDS } from '../labels'

export const labelsChannels = {
  labelsList: 'labels:list',
  labelsAdd: 'labels:add',
  labelsRename: 'labels:rename',
  labelsDelete: 'labels:delete'
} as const

/** Every user-settable field of one session (spec §5). Sent whole by Update. */
export interface LabelUpdate {
  sessionId: string
  /** Null means Claude Code's title (or "Untitled session · …") applies. */
  title: string | null
  /** Required: every session has a project. Created when no name matches ignoring case. */
  project: string
  task: string | null
  taskTypes: string[]
  tags: string[]
  /** 1 to 5; null is "Not rated", never 0. */
  rating: number | null
  note: string | null
}

export type SessionLabels = Omit<LabelUpdate, 'sessionId'>

/** An existing name and how many sessions use it. */
export interface LabelOption {
  name: string
  sessions: number
}

export type LabelKind = (typeof LABEL_KINDS)[number]

/** Every label name by kind, most used first. A name with 0 sessions was added in Labels and is kept. */
export type LabelSummary = Record<LabelKind, LabelOption[]>

export interface LabelAdd {
  kind: LabelKind
  name: string
}

export interface LabelRename {
  kind: LabelKind
  from: string
  to: string
}

/** `sessions` is the count the user confirmed; a different real count deletes nothing. */
export interface LabelDelete {
  kind: LabelKind
  name: string
  sessions: number
}

export type LabelsListResult = { ok: true; data: LabelSummary } | { ok: false; error: 'no_consent' }

export type LabelAddResult =
  { ok: true; name: string } | { ok: false; error: 'no_consent' | 'busy' | 'exists' }

export type LabelRenameResult =
  | { ok: true; name: string; sessions: number }
  | { ok: false; error: 'no_consent' | 'busy' | 'exists' | 'not_found' }

export type LabelDeleteResult =
  | { ok: true; sessions: number }
  | { ok: false; error: 'no_consent' | 'busy' | 'not_found' }
  /** A project in use, or a count that differs from the one confirmed; `sessions` is the real count. */
  | { ok: false; error: 'in_use' | 'changed'; sessions: number }

export interface BulkNameChange {
  add: string[]
  remove: string[]
}

/** One change to several sessions of the page (spec §6.3). Null means no change to that field. */
export interface BulkEdit {
  sessionIds: string[]
  tags: BulkNameChange
  taskTypes: BulkNameChange
  task: string | null
  project: string | null
}

export interface BulkUpdateDone {
  /** Sessions that really changed. */
  sessions: number
  created: { kind: LabelKind; name: string }[]
  /** Names no session uses any more, removed with the edit. */
  pruned: { kind: LabelKind; name: string }[]
}

export type BulkUpdateResult =
  | { ok: true; data: BulkUpdateDone }
  | { ok: false; error: 'no_consent' | 'not_found' | 'too_many' | 'busy' }

export interface LabelsApi {
  labels: {
    list: () => Promise<LabelsListResult>
    add: (request: LabelAdd) => Promise<LabelAddResult>
    rename: (request: LabelRename) => Promise<LabelRenameResult>
    delete: (request: LabelDelete) => Promise<LabelDeleteResult>
  }
}
