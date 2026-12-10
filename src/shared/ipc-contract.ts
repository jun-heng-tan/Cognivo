/** Single source of truth for IPC between main, preload and renderer. No Node/DOM imports. */

export const IPC_CHANNELS = {
  ping: 'app:ping',
  consentGet: 'consent:get',
  consentGrant: 'consent:grant',
  consentRevoke: 'consent:revoke',
  appQuit: 'app:quit',
  importStatus: 'import:status',
  importStart: 'import:start',
  logWrite: 'log:write',
  dashboardGet: 'dashboard:get',
  appBoot: 'app:boot',
  recoveryReset: 'recovery:reset',
  recoveryQuit: 'recovery:quit',
  diagnosticsInfo: 'diagnostics:info',
  diagnosticsReveal: 'diagnostics:reveal',
  sourcesDefault: 'sources:default',
  sourcesList: 'sources:list',
  sourcesBrowse: 'sources:browse',
  sourcesAdd: 'sources:add',
  sourcesRemove: 'sources:remove',
  sourcesCompleteSetup: 'sources:completeSetup',
  dataSummary: 'data:summary',
  retentionGet: 'retention:get',
  retentionPreview: 'retention:preview',
  retentionSave: 'retention:save',
  databaseDelete: 'database:delete',
  pricingGet: 'pricing:get',
  pricingSetRates: 'pricing:setRates',
  pricingResetModel: 'pricing:resetModel',
  pricingResetAll: 'pricing:resetAll',
  pricingRecalculate: 'pricing:recalculate',
  sessionsList: 'sessions:list',
  sessionsGet: 'sessions:get',
  sessionsUpdate: 'sessions:update',
  sessionsBulkUpdate: 'sessions:bulk-update',
  sessionsSubagentDescriptions: 'sessions:subagent-descriptions',
  sessionsCalls: 'sessions:calls',
  sessionsTurnFigures: 'sessions:turn-figures',
  transcriptTurns: 'transcript:turns',
  transcriptTurn: 'transcript:turn',
  transcriptFind: 'transcript:find',
  labelsList: 'labels:list',
  labelsAdd: 'labels:add',
  labelsRename: 'labels:rename',
  labelsDelete: 'labels:delete',
  /** Renderer → main: whether the session detail has unsaved edits (guards window close and quit). */
  appSetUnsaved: 'app:set-unsaved',
  /** Main → renderer: a close or quit was held back because of unsaved edits. */
  appLeaveRequested: 'app:leave-requested',
  /** Renderer → main: the user chose "Discard and leave"; finish the held-back close or quit. */
  appLeaveConfirmed: 'app:leave-confirmed'
} as const

export const PING_MAX_LENGTH = 200

export interface PingRequest {
  message: string
}

export interface PingResponse {
  message: string
  receivedAt: number
}

/** 'outdated' = granted under an older policy version; needs re-consent. */
export interface ConsentState {
  status: 'not_granted' | 'granted' | 'revoked' | 'outdated'
  grantedAt: string | null
  policyVersion: number
  currentPolicyVersion: number
}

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

export interface LogWriteRequest {
  level: 'error' | 'warn' | 'info'
  event: string
  /** Numbers, booleans and short code strings only; anything else is dropped by main. */
  fields?: Record<string, number | boolean | string>
}

export const DASHBOARD_RANGES = ['today', '7d', '30d', 'all'] as const
export type DashboardRangeId = (typeof DASHBOARD_RANGES)[number]

/** A preset period, or a custom span of whole local days ('YYYY-MM-DD', inclusive). */
export type DashboardSelection =
  { range: DashboardRangeId } | { range: 'custom'; from: string; to: string }

export type DashboardRequest = DashboardSelection

export type CertaintyLabel = 'measured' | 'estimated' | 'inferred'

/** Why a value is null. Null always means "not available", never zero. */
export type NullReason =
  'no_activity' | 'no_tool_calls' | 'unpriced' | 'incomplete' | 'pricing_unavailable' | 'no_usage'

/** Money is integer micro-dollars (1 USD = 1_000_000). */
export interface DashboardMoney {
  microUsd: number | null
  label: CertaintyLabel
  reason?: NullReason
}

export interface DashboardRangeInfo {
  id: DashboardRangeId | 'custom'
  fromIso: string | null
  toIso: string
  granularity: 'hour' | 'day' | 'week'
  timeZone: string
}

/** Estimated cost at API list prices, summed from the usage rollup (running sessions included). */
export interface DashboardSpend {
  microUsd: number | null
  label: CertaintyLabel
  /** Distinct sessions with a priced cost in the range. */
  sessionCount: number
  /** Messages in range whose model has no price; not in the total. */
  unpricedCount: number
  /** Messages in range missing an input or output token count; not in the total. */
  incompleteCount: number
  reason?: NullReason
}

export interface DashboardCount {
  value: number
  label: CertaintyLabel
}

export interface DashboardPoint {
  bucketStart: string
  /** Null when no priced message falls in the bucket. */
  microUsd: number | null
}

export interface DashboardProjectShare {
  name: string
  microUsd: number
  share: number
  label: CertaintyLabel
}

export interface DashboardModelRow {
  model: string
  microUsd: number | null
  requests: number
  label: CertaintyLabel
  /** Distinct sessions in range with rollup activity for this model. */
  sessions: number
  /** microUsd / sessions, rounded; null when there is no cost or no sessions. */
  avgMicroUsdPerSession: number | null
  /** Why microUsd is null; absent when it has a value. */
  reason?: NullReason
  /** Measured token counts; null when the model has no recorded value for that type. */
  tokens: {
    input: number | null
    output: number | null
    cache_read: number | null
    cache_creation: number | null
  }
}

export interface DashboardTokenSlice {
  kind: 'input' | 'output' | 'cache_creation' | 'cache_read'
  tokens: number | null
  label: CertaintyLabel
}

export interface DashboardData {
  range: DashboardRangeInfo
  headline: {
    spend: DashboardSpend
    sessions: DashboardCount
    projects: DashboardCount
    toolErrorRate: {
      value: number | null
      label: CertaintyLabel
      reason?: NullReason
      toolCalls: number
    }
  }
  points: DashboardPoint[]
  pointsLabel: CertaintyLabel
  byProject: DashboardProjectShare[]
  byModel: DashboardModelRow[]
  tokenMix: DashboardTokenSlice[]
  /** True when prices changed since stored costs were calculated (Pricing → Recalculate). */
  costsStale: boolean
}

export type RecoveryCode = 'cannot_open' | 'migration_failed' | 'newer_version'

export type DashboardResult = { ok: true; data: DashboardData } | { ok: false; error: 'no_consent' }

export interface DiagnosticsInfo {
  logFolder: string
  appVersion: string
  /** PRAGMA user_version, or null when the database is not open (recovery). */
  dbSchemaVersion: number | null
}

export type BootInfo =
  | { state: 'ok' }
  | { state: 'recovery'; code: RecoveryCode; userVersion?: number; appSchemaVersion?: number }

export type DatabaseDeleteResult =
  | { ok: true }
  | { ok: false; code: 'confirmation_required' | 'sync_still_running' | 'delete_failed' }

/** ok=false means main refused (wrong state); the renderer should do nothing. */
export interface RecoveryActionResult {
  ok: boolean
}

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

/** Rates in $ per million tokens (configuration values, not money). */
export interface PricingTokenRates {
  input: number
  output: number
  cacheWrite5m: number
  cacheWrite1h: number
  cacheRead: number
}

export interface PricingRow {
  modelId: string
  label: string
  family: string
  defaults: PricingTokenRates | null
  custom: Partial<PricingTokenRates> | null
  effective: PricingTokenRates
  bundled: boolean
}

export interface PricingRules {
  /** Per bundled model; only models that have the rule are listed. */
  models: Record<
    string,
    {
      longContext?: {
        thresholdInputTokens: number
        inputMultiplier: number
        outputMultiplier: number
      }
      fastMultiplier?: number
    }
  >
  webSearchPerRequest: number
  inferenceGeoMultiplier: Record<string, number>
}

export interface DetectedModel {
  modelId: string
  state: 'unpriced' | 'fallback'
  fallbackModelId: string | null
  requestCount: number
}

export interface PricingGetResult {
  loadError: string | null
  asOf: string | null
  sourceUrl: string | null
  models: PricingRow[]
  rules: PricingRules | null
  /** null without consent. */
  detected: DetectedModel[] | null
  costState: 'current' | 'stale'
  /** Set only while a recalculation is running. */
  recalc: { running: true; sessionsDone: number; sessionsTotal: number } | null
  lastRecalculatedAt: string | null
}

export interface PricingFieldError {
  field: string
  code:
    | 'invalid_number'
    | 'negative'
    | 'too_many_decimals'
    | 'required'
    | 'unknown_model'
    | 'unknown_field'
}

export type PricingSetRatesResult = { ok: true } | { ok: false; errors: PricingFieldError[] }

export type PricingRecalculateResult =
  | { ok: true }
  | { ok: false; code: 'no_consent' | 'busy' | 'not_stale' | 'resetting' | 'no_pricing' }

export const SESSION_SORTS = ['start', 'cost', 'tokens', 'errors', 'rating'] as const
/** Always descending; "not available" sorts last. */
export type SessionSort = (typeof SESSION_SORTS)[number]
export const SESSION_PAGE_SIZE = 10

/** A rating range (1 to 5, inclusive), only sessions not rated, or any. */
export type RatingFilter = { min: number; max: number } | 'not_rated' | null

/** Sessions list filters. Dates are whole local days ('YYYY-MM-DD', inclusive) of the session start. */
export interface SessionListQuery {
  page: number
  sort: SessionSort
  /** Matches title, project, task, tags and rating note, case-insensitive. Empty means no search. */
  search: string
  /** Project names (last folder segment, or "Unknown"); empty means all. */
  projects: string[]
  /** Normalized model ids; a session matches if any response used one. Empty means all. */
  models: string[]
  /** Task type names; a session matches if it has any of them. Empty means all. */
  taskTypes: string[]
  /** Task names; empty means all. */
  tasks: string[]
  /** Tag names; a session matches if it has any of them. Empty means all. */
  tags: string[]
  rating: RatingFilter
  from: string | null
  to: string | null
}

/** One figure with its certainty. Null means "not available" (with a reason), never zero. */
export interface Figure<T> {
  value: T | null
  label: CertaintyLabel
  reason?: string
}

/** A session card: stored figures only, never conversation text. */
export interface SessionCard {
  sessionId: string
  /** The user's title, else Claude Code's ai-title; null shows "Untitled session · date, time". */
  title: string | null
  startedAt: string | null
  /** First to last activity. */
  durationMs: Figure<number>
  /** The user's project; the folder name until labels exist. */
  project: string
  /** Estimated cost at API list prices, subagents included. */
  cost: Figure<number> & { uncostedMessages: number }
  /** Input + output + cache read + cache write, subagents included. */
  totalTokens: Figure<number>
  erroredToolCalls: Figure<number>
  /** Distinct skill names attributed to responses, most used first. */
  skills: string[]
  gitBranch: string | null
  /** 1 to 5; null is "Not rated", never 0. */
  rating: number | null
  task: string | null
  taskTypes: string[]
  tags: string[]
}

export interface SessionListPage {
  items: SessionCard[]
  /** Sessions matching the filters. */
  total: number
  /** The page served, clamped to [1, pageCount]. */
  page: number
  pageCount: number
  pageSize: number
  /** Values the filters can offer, across all sessions. */
  options: {
    projects: string[]
    models: string[]
    tasks: string[]
    tags: string[]
    taskTypes: string[]
  }
}

export type SessionListResult =
  { ok: true; data: SessionListPage } | { ok: false; error: 'no_consent' }

/** Lengths the label fields accept, after whitespace is collapsed. */
export const LABEL_LIMITS = { title: 200, name: 120, note: 1000, listItems: 50 } as const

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

export interface SessionModelRow {
  /** Normalized model id, or 'unknown'. */
  model: string
  tokens: Figure<number>
  cost: Figure<number>
  /** Share of the session's estimated cost, 0 to 1; null when the cost is not available. */
  costShare: number | null
}

/** One skill; its cost and tokens include the subagents it started. */
export interface SessionSkillRow {
  /** null is "No skill". */
  skill: string | null
  /** Skill tool calls. A called skill with no attributed responses has no tokens or cost ('no_responses'). */
  calls: number
  tokens: Figure<number>
  cost: Figure<number>
  /** The part of cost from subagents, micro-dollars; null when there is none. */
  subagentCost: number | null
  /** Share of the session's estimated cost, 0 to 1; null when the cost is not available. */
  costShare: number | null
}

/** One subagent run. Its description is read on demand (sessions.subagentDescriptions). */
export interface SessionSubagentRow {
  agentId: string
  type: string | null
  /** Skills its responses belong to; empty is "No skill". */
  skills: string[]
  models: string[]
  tokens: Figure<number>
  cost: Figure<number>
  toolCalls: number
  errored: Figure<number>
}

export interface SessionMcpRow {
  server: string
  calls: number
  errored: Figure<number>
}

/**
 * One row of the Tools table. Each response is in exactly one row: a single tool, "several" (more than one tool), or
 * "none" (no tool call). Rows add up to the session cost. Calls and errors count every call to a tool, including
 * calls made in several-tool responses; they are null for "several" and "none".
 */
export interface ToolCostRow {
  kind: 'tool' | 'several' | 'none'
  /** The tool name; empty for "several" and "none". */
  name: string
  calls: number | null
  errors: Figure<number> | null
  tokens: Figure<number>
  cost: Figure<number>
  /** Share of the session's estimated cost, 0 to 1; null when the cost is not available. */
  costShare: number | null
}

/** Responses that made at least one errored call, each counted once. A slice of the session cost, not extra. */
export interface SpentOnErrors {
  cost: Figure<number>
  tokens: Figure<number>
  /** Share of the session's estimated cost, 0 to 1; null when either is not available. */
  share: number | null
  /** Responses that made an errored call. */
  responses: number
  /** Of those, the ones with no priced cost (left out of the amount). */
  unpriced: number
  /** In turn order; "Session start" (null) first. */
  turns: {
    turnId: string | null
    turnNumber: number | null
    tools: string[]
    cost: Figure<number>
  }[]
}

export interface SessionCompaction {
  occurredAt: string
  trigger: string | null
  tokensBefore: number | null
  tokensAfter: number | null
}

/** The session detail: stored figures and the user's labels, never conversation text. */
export interface SessionDetail {
  sessionId: string
  /** Claude Code's ai-title. The heading shows labels.title when set. */
  importedTitle: string | null
  startedAt: string | null
  endedAt: string | null
  cwd: string | null
  /** The main branch: the one with the most turns. */
  gitBranch: string | null
  /** The last Claude Code version and entrypoint seen. */
  claudeVersion: string | null
  entrypoint: string | null
  labels: SessionLabels
  /** The folder's project name, shown as the default in the project hint. */
  defaultProject: string
  /** When the labels were last saved; null when never edited. */
  labelsUpdatedAt: string | null
  options: {
    projects: LabelOption[]
    tasks: LabelOption[]
    tags: LabelOption[]
    taskTypes: LabelOption[]
  }
  summary: {
    cost: Figure<number> & {
      uncostedMessages: number
      main: Figure<number>
      subagent: Figure<number>
    }
    tokens: {
      input: Figure<number>
      output: Figure<number>
      cacheRead: Figure<number>
      cacheWrite: Figure<number>
      total: Figure<number>
    }
    durationMs: Figure<number>
    /** Sum of turn durations. */
    activeMs: Figure<number>
    turns: Figure<number>
    toolCalls: Figure<number>
    erroredToolCalls: Figure<number>
    linesAdded: Figure<number>
    linesRemoved: Figure<number>
    /** Most expensive first; the totals match the session. */
    models: SessionModelRow[]
    /** Most expensive first, "No skill" last; the totals match the session. Empty when no skill was used. */
    skills: SessionSkillRow[]
    /** Most expensive first. */
    subagents: SessionSubagentRow[]
    /** Most calls first. */
    mcpServers: SessionMcpRow[]
    /** Tool rows most expensive first, then "several", then "none"; the totals match the session. */
    tools: ToolCostRow[]
    spentOnErrors: SpentOnErrors
    /** Distinct files named in tool calls (paths are stored hashed). */
    filesTouched: number
    /** Most turns first. */
    branches: { name: string; turns: number }[]
    compactions: SessionCompaction[]
    /** Part of the output tokens. */
    thinkingTokens: Figure<number>
    /** Tool calls the user rejected. */
    rejectedToolCalls: Figure<number>
    /** Claude Code's own total of time spent in API requests. */
    apiMs: Figure<number>
    /** Most responses first. */
    efforts: { effort: string; responses: number }[]
  }
}

export type SessionDetailResult =
  { ok: true; data: SessionDetail } | { ok: false; error: 'no_consent' | 'not_found' }

export type CallOutcome = 'succeeded' | 'errored' | 'rejected' | 'unknown'

/** One tool call. Its cost is the cost of the response that made it, never split or summed across calls (D22). */
export interface CallRow {
  toolUseId: string
  tool: string
  /** The server of an `mcp__<server>__<tool>` call. */
  mcpServer: string | null
  /** Rejected (the user said no) wins over errored; unknown means no result was recorded. */
  outcome: CallOutcome
  /** The call's time, else its response's. */
  occurredAt: string | null
  /** null is the "Session start" group. */
  turnId: string | null
  /** 1-based; null for "Session start". */
  turnNumber: number | null
  where: { kind: 'main' } | { kind: 'subagent'; agentId: string; agentType: string | null }
  responseCost: Figure<number>
  /** Calls made by the same response. */
  sharedBy: number
  /** For an Agent call: the run it started, separate from the response cost. */
  run: {
    agentId: string
    agentType: string | null
    cost: Figure<number>
    tokens: Figure<number>
    toolCalls: number
    errored: Figure<number>
  } | null
}

export interface CallSort {
  by: 'time' | 'cost'
  dir: 'asc' | 'desc'
}

/** Filters combine with AND; `tools` matches any of its names. */
export interface CallQuery {
  sessionId: string
  errors: boolean
  subagents: boolean
  rejected: boolean
  tools: string[]
  sort: CallSort
}

export interface CallPage {
  /** Every call that matches. One session is bounded, so there is no paging; the renderer virtualises. */
  rows: CallRow[]
  /** Every call in the session. */
  total: number
  /** Every tool with its calls, by name, for the picker. */
  toolCounts: { tool: string; calls: number }[]
  /** The responses behind the matching calls, each counted once. */
  responses: { count: number; cost: Figure<number>; unpriced: number }
}

export type CallsResult =
  { ok: true; data: CallPage } | { ok: false; error: 'no_consent' | 'not_found' }

/** One turn from stored figures only; null turnId is the "Session start" group before the first prompt. */
export interface TurnFigureRow {
  turnId: string | null
  /** 1-based; null for "Session start". */
  number: number | null
  promptedAt: string | null
  durationMs: Figure<number>
  tokens: Figure<number>
  cost: Figure<number>
  toolCalls: number
  tools: { name: string; calls: number }[]
  /** Calls that errored (a rejected call is not errored). */
  erroredCalls: number
  /** Distinct tools with an errored call. */
  erroredTools: string[]
  /** Cost of the responses that made an errored call, each counted once. */
  erroredCost: Figure<number>
  skills: string[]
  hasCompaction: boolean
  subagentRuns: { agentId: string; agentType: string | null }[]
}

export interface TurnFigures {
  /** The start group first (only when something lands in it), then one row per turn. */
  rows: TurnFigureRow[]
}

export type TurnFiguresResult =
  { ok: true; data: TurnFigures } | { ok: false; error: 'no_consent' | 'not_found' }

/** What a transcript entry is (spec §7.2). */
export type EntryKind =
  | 'prompt'
  | 'slash'
  | 'notification'
  | 'injected'
  | 'text'
  | 'thinking'
  | 'tool_call'
  | 'tool_result'
  | 'compaction'
  | 'system'

/** Why Claude Code's file could not be read. The renderer then falls back to the stored figures. */
export type TranscriptMissingReason = 'file_missing' | 'outside_sources' | 'unreadable'

/** The turn list's filters; they combine with AND, and `tools` matches any of its names (spec §7.2). */
export interface TurnFilters {
  /** Turns that start with a typed prompt (not a slash command). */
  prompts: boolean
  /** Turns with a slash command entry (a command that starts the turn, or a built-in one inside it). */
  slash: boolean
  /** Turns with any tool call; ignored while `tools` names some. */
  toolCalls: boolean
  /** Turns that called any of these tools. */
  tools: string[]
  errors: boolean
  subagents: boolean
  compaction: boolean
}

export interface TranscriptTurnsQuery {
  sessionId: string
  offset: number
  /** 1 to 500. */
  limit: number
  /** Applied to the whole session before paging. */
  filters?: TurnFilters
}

export interface TranscriptTurnQuery {
  sessionId: string
  /** null is the "Session start" group. */
  turnId: string | null
}

export interface TranscriptFindQuery {
  sessionId: string
  query: string
  /** Only turns that pass these filters are searched, so Find steps through what the list shows. */
  filters?: TurnFilters
}

/** One turn found in the file, joined with its stored figures. Text is read from the file and never stored. */
export interface TurnSummary {
  /** null is the "Session start" group. */
  turnId: string | null
  /** 1-based; null for "Session start". */
  number: number | null
  /** The first 200 characters of the prompt, whitespace collapsed; empty for "Session start". */
  preview: string
  /** The kinds of entry in the turn, for filters. */
  kinds: EntryKind[]
  /** How many entries the turn has ("n entries before your first prompt" on Session start). */
  entries: number
  /** null when the turn was written after the last sync. */
  figures: TurnFigureRow | null
}

export interface TranscriptToolInput {
  /** The file path, command, pattern, url, description or skill, cut to 300 characters. */
  summary: string
  /** Edit and MultiEdit. */
  edit?: { old: string; new: string }[]
  /** Write. */
  write?: string
}

export type TranscriptEntry =
  | { kind: 'prompt' | 'text' | 'thinking' | 'notification'; text: string }
  | { kind: 'injected'; label: string; text: string }
  | { kind: 'slash'; command: string; args: string; output: string | null }
  | {
      kind: 'compaction'
      trigger: string | null
      preTokens: number | null
      postTokens: number | null
      summary: string | null
    }
  | { kind: 'system'; subtype: string; text: string | null }
  | {
      kind: 'tool'
      /** The tool use id. */
      callKey: string
      tool: string
      mcpServer: string | null
      at: string | null
      input: TranscriptToolInput
      output: string | null
      outputTruncated: boolean
      outcome: CallOutcome
      responseCost: Figure<number>
      sharedBy: number
    }
  | {
      kind: 'subagent'
      callKey: string
      agentId: string
      agentType: string | null
      description: string | null
      run: NonNullable<CallRow['run']>
      /** null when the subagent file could not be read (see `missing`). */
      entries: TranscriptEntry[] | null
      missing?: TranscriptMissingReason
    }

export interface TurnContent {
  turnId: string | null
  entries: TranscriptEntry[]
}

/** Without the file, nothing is returned but the reason. */
export type TranscriptOutcome<T> =
  ({ status: 'ok' } & T) | { status: 'missing'; reason: TranscriptMissingReason }

export type TranscriptTurnsResult =
  | {
      ok: true
      data: TranscriptOutcome<{
        /** All turns in the session. */
        total: number
        /** The turns that pass the filters (equals `total` without filters). */
        matched: number
        /** The page of matched turns. */
        turns: TurnSummary[]
        /** Tool calls per tool over the whole session, for the tool picker. */
        toolCounts: { tool: string; calls: number }[]
        skippedLines: number
      }>
    }
  | { ok: false; error: 'no_consent' | 'not_found' }

export type TranscriptTurnResult =
  | { ok: true; data: TranscriptOutcome<{ content: TurnContent }> }
  | { ok: false; error: 'no_consent' | 'not_found' }

export type TranscriptFindResult =
  | {
      ok: true
      data: TranscriptOutcome<{
        /** `index` is the turn's position in the filtered list `transcript:turns` pages over. */
        matches: { turnId: string | null; count: number; index: number }[]
      }>
    }
  | { ok: false; error: 'no_consent' | 'not_found' }

/** Description by agent id; null when Claude Code's file is missing or has none. Never stored. */
export type SubagentDescriptionsResult =
  { ok: true; data: Record<string, string | null> } | { ok: false; error: 'no_consent' }

export type SessionUpdateResult =
  { ok: true; data: SessionDetail } | { ok: false; error: 'no_consent' | 'not_found' | 'busy' }

export const LABEL_KINDS = ['project', 'taskType', 'task', 'tag'] as const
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

/** Why main held back a close or quit. */
export type LeaveKind = 'close' | 'quit'

export interface Api {
  ping: (request: PingRequest) => Promise<PingResponse>
  /** Quits the app. Main only allows it before consent has ever been given. */
  quit: () => Promise<RecoveryActionResult>
  consent: {
    get: () => Promise<ConsentState>
    grant: () => Promise<ConsentState>
    revoke: () => Promise<ConsentState>
  }
  import: {
    status: () => Promise<ImportRunStatus>
    start: () => Promise<ImportStartResult>
  }
  log: {
    write: (request: LogWriteRequest) => Promise<void>
  }
  dashboard: {
    get: (request: DashboardSelection) => Promise<DashboardResult>
  }
  boot: {
    get: () => Promise<BootInfo>
  }
  diagnostics: {
    info: () => Promise<DiagnosticsInfo>
    reveal: () => Promise<void>
  }
  recovery: {
    reset: () => Promise<RecoveryActionResult>
    quit: () => Promise<RecoveryActionResult>
  }
  sources: {
    default: () => Promise<{ path: string }>
    list: () => Promise<SourcesListResult>
    browse: () => Promise<{ path: string | null }>
    add: (path: string) => Promise<SourceAddResult>
    remove: (id: string) => Promise<SourceRemoveResult>
    completeSetup: (path: string) => Promise<SourceCompleteSetupResult>
  }
  data: {
    summary: () => Promise<DataSummaryResult>
  }
  database: {
    delete: (confirm: string) => Promise<DatabaseDeleteResult>
  }
  retention: {
    get: () => Promise<RetentionSetting>
    preview: (days: number | null) => Promise<RetentionPreviewResult>
    save: (days: number | null, confirm?: string) => Promise<RetentionSaveResult>
  }
  pricing: {
    get: () => Promise<PricingGetResult>
    setRates: (modelId: string, rates: Partial<PricingTokenRates>) => Promise<PricingSetRatesResult>
    resetModel: (modelId: string) => Promise<{ ok: boolean }>
    resetAll: () => Promise<{ ok: boolean }>
    recalculate: () => Promise<PricingRecalculateResult>
  }
  sessions: {
    list: (query: SessionListQuery) => Promise<SessionListResult>
    get: (sessionId: string) => Promise<SessionDetailResult>
    update: (update: LabelUpdate) => Promise<SessionUpdateResult>
    bulkUpdate: (edit: BulkEdit) => Promise<BulkUpdateResult>
    subagentDescriptions: (sessionId: string) => Promise<SubagentDescriptionsResult>
    calls: (query: CallQuery) => Promise<CallsResult>
    turnFigures: (sessionId: string) => Promise<TurnFiguresResult>
  }
  transcript: {
    turns: (query: TranscriptTurnsQuery) => Promise<TranscriptTurnsResult>
    turn: (query: TranscriptTurnQuery) => Promise<TranscriptTurnResult>
    find: (query: TranscriptFindQuery) => Promise<TranscriptFindResult>
  }
  labels: {
    list: () => Promise<LabelsListResult>
    add: (request: LabelAdd) => Promise<LabelAddResult>
    rename: (request: LabelRename) => Promise<LabelRenameResult>
    delete: (request: LabelDelete) => Promise<LabelDeleteResult>
  }
  leaveGuard: {
    /** Tells main whether a close or quit must be held back. */
    setUnsaved: (unsaved: boolean) => Promise<void>
    /** Finishes the close or quit main held back. */
    confirm: () => Promise<void>
    /** Called when main holds back a close or quit. Returns an unsubscribe function. */
    onLeaveRequested: (listener: (kind: LeaveKind) => void) => () => void
  }
}
