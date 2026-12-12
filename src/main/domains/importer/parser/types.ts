// Normalised records produced by the parser. Aligned with src/main/store/schema.ts columns, but no drizzle import.
// Privacy: none of these shapes can carry message text, thinking, tool input bodies, tool result content or prompt text.

export type FileKind = 'session' | 'subagent'

export interface ParseContext {
  fileKind: FileKind
  /** Session id taken from the filename (session) or parent folder (subagent). */
  sessionId: string
  agentId?: string
}

export interface SessionMetaRecord {
  kind: 'session_meta'
  sessionId: string
  cwd: string | null
  gitBranch: string | null
  entrypoint: string | null
  version: string | null
  /** From an ai-title record only (display name). */
  title: string | null
  timestamp: string | null
}

export interface ToolUseRef {
  toolUseId: string
  toolName: string
}

// Caller note (dedupeUsage semantic): one API response is written as several assistant records (one per content
// block) that share message.id and carry IDENTICAL usage. The parser returns one api_usage per assistant record and
// one tool_use per block. The caller must count usage ONCE per messageId (first wins) and keep every tool_use.
export interface ApiUsageRecord {
  kind: 'api_usage'
  sessionId: string
  messageId: string
  agentId: string | null
  model: string | null
  timestamp: string | null
  inputTokens: number | null
  outputTokens: number | null
  cacheCreationTokens: number | null
  cacheCreation5mTokens: number | null
  cacheCreation1hTokens: number | null
  cacheReadTokens: number | null
  thinkingTokens: number | null
  webSearchRequests: number | null
  webFetchRequests: number | null
  stopReason: string | null
  effort: string | null
  attributionSkill: string | null
  mcpServer: string | null
  requestId: string | null
  speed: string | null
  serviceTier: string | null
  inferenceGeo: string | null
  toolUses: ToolUseRef[]
}

export interface ToolUseRecord {
  kind: 'tool_use'
  sessionId: string
  toolUseId: string
  toolName: string
  messageId: string | null
  agentId: string | null
  timestamp: string | null
  /** sha256(path) truncated to 16 hex chars; null when the tool has no file_path. */
  filePathHash: string | null
  /** The Skill tool's `input.skill` (the name only, never its arguments); null for every other tool. */
  skillName: string | null
}

export interface ToolResultRecord {
  kind: 'tool_result'
  sessionId: string
  toolUseId: string
  /** null when the record gives no error information. */
  isError: boolean | null
  interrupted: boolean | null
  timestamp: string | null
}

export interface PermissionRecord {
  kind: 'permission'
  sessionId: string
  /** Tool use the decision belongs to (first tool_result in the same record), when known. */
  toolUseId: string | null
  decision: 'accept' | 'reject'
  source: string | null
  humanRejected: boolean
  timestamp: string | null
}

export interface HumanPromptRecord {
  kind: 'human_prompt'
  sessionId: string
  uuid: string
  timestamp: string | null
  promptLengthChars: number
  gitBranch: string | null
}

export interface TurnDurationRecord {
  kind: 'turn_duration'
  sessionId: string
  uuid: string | null
  /** Linked turn (the record's parentUuid) when available. */
  parentUuid: string | null
  timestamp: string | null
  durationMs: number | null
  messageCount: number | null
}

/** A compact_boundary record. Its content is never copied. */
export interface CompactionRecord {
  kind: 'compaction'
  sessionId: string
  uuid: string
  agentId: string | null
  timestamp: string | null
  trigger: string | null
  preTokens: number | null
  postTokens: number | null
}

/** From agent-<id>.meta.json. Cannot carry the description. */
export interface AgentMeta {
  agentType: string | null
  toolUseId: string | null
}

export interface CostStateRecord {
  kind: 'cost_state'
  sessionId: string
  apiDurationMs: number | null
  linesAdded: number | null
  linesRemoved: number | null
  startTime: string | null
}

export type ParsedRecord =
  | SessionMetaRecord
  | ApiUsageRecord
  | ToolUseRecord
  | ToolResultRecord
  | PermissionRecord
  | HumanPromptRecord
  | TurnDurationRecord
  | CompactionRecord
  | CostStateRecord

export interface ParsedLine {
  kind: 'parsed'
  /** Claude Code version on the record, if present. Informational; see isTestedVersion. */
  version: string | null
  /** Session id from the record (sessionId, fallback session_id, fallback ctx). */
  sessionId: string
  /** True when the record's own session id differs from ctx.sessionId. */
  sessionMismatch: boolean
  records: ParsedRecord[]
}
export interface SkippedLine {
  kind: 'skipped'
  reason: string
}
export interface ErrorLine {
  kind: 'error'
  reason: string
}
/** A line may yield several records (e.g. a user record with tool results and a permission decision). */
export type ParseResult = ParsedLine | SkippedLine | ErrorLine
