// Pure Claude Code history parser. The ONLY module that knows the file format. No I/O, no DB, no electron.
import { createHash } from 'node:crypto'
import { isTypedPrompt } from './classify'
import type {
  AgentMeta,
  ApiUsageRecord,
  CostStateRecord,
  ParseContext,
  ParsedRecord,
  ParseResult,
  ToolUseRef
} from './types'

export * from './types'
export * from './classify'
export * from './agent-meta'

type Obj = Record<string, unknown>

const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const bool = (v: unknown): boolean | null => (typeof v === 'boolean' ? v : null)

/** True for the Claude Code version the fixtures and field survey cover (2.1.x). Informational only: it never
 *  gates parsing or file status. Other versions parse the same way and are only counted by the caller. */
export function isTestedVersion(version: string | null | undefined): boolean {
  return typeof version === 'string' && /^2\.1\.\d+/.test(version)
}

/** True for a skip/error reason that means the format differs from what the parser knows (a record type it has
 *  never seen, or a parser crash). Bad JSON is not drift: a half-written last line is normal. */
export function isDriftReason(reason: string): boolean {
  return reason.startsWith('unknown_type:') || reason.startsWith('parser_exception:')
}

/** sha256 of the path, first 16 hex chars. The raw path is never kept. */
export function hashPath(path: string): string {
  return createHash('sha256').update(path).digest('hex').slice(0, 16)
}

function parseAssistant(rec: Obj, sessionId: string, ctx: ParseContext): ParsedRecord[] {
  const msg = isObj(rec.message) ? rec.message : null
  const messageId = msg ? str(msg.id) : null
  if (!msg || !messageId) return []
  // Claude Code writes local placeholders (API errors, interruptions) as model "<synthetic>": not API responses.
  if (msg.model === '<synthetic>') return []
  const timestamp = str(rec.timestamp)
  const agentId = str(rec.agentId) ?? ctx.agentId ?? null
  const usage = isObj(msg.usage) ? msg.usage : {}
  const cc = isObj(usage.cache_creation) ? usage.cache_creation : {}
  const details = isObj(usage.output_tokens_details) ? usage.output_tokens_details : {}
  const server = isObj(usage.server_tool_use) ? usage.server_tool_use : {}

  const toolUses: ToolUseRef[] = []
  const records: ParsedRecord[] = []
  if (Array.isArray(msg.content)) {
    for (const block of msg.content) {
      if (!isObj(block) || block.type !== 'tool_use') continue
      const id = str(block.id)
      const name = str(block.name)
      if (!id || !name) continue
      toolUses.push({ toolUseId: id, toolName: name })
      const input = isObj(block.input) ? block.input : {}
      const path = str(input.file_path)
      records.push({
        kind: 'tool_use',
        sessionId,
        toolUseId: id,
        toolName: name,
        messageId,
        agentId,
        timestamp,
        filePathHash: path ? hashPath(path) : null,
        skillName: name === 'Skill' ? str(input.skill) : null
      })
    }
  }

  const usageRec: ApiUsageRecord = {
    kind: 'api_usage',
    sessionId,
    messageId,
    agentId,
    model: str(msg.model) ?? str(rec.requestedModel),
    timestamp,
    inputTokens: num(usage.input_tokens),
    outputTokens: num(usage.output_tokens),
    cacheCreationTokens: num(usage.cache_creation_input_tokens),
    cacheCreation5mTokens: num(cc.ephemeral_5m_input_tokens),
    cacheCreation1hTokens: num(cc.ephemeral_1h_input_tokens),
    cacheReadTokens: num(usage.cache_read_input_tokens),
    thinkingTokens: num(details.thinking_tokens),
    webSearchRequests: num(server.web_search_requests),
    webFetchRequests: num(server.web_fetch_requests),
    stopReason: str(msg.stop_reason),
    effort: str(rec.effort),
    attributionSkill: str(rec.attributionSkill),
    mcpServer: str(rec.attributionMcpServer),
    requestId: str(rec.requestId),
    speed: str(usage.speed),
    serviceTier: str(usage.service_tier),
    inferenceGeo: str(usage.inference_geo),
    toolUses
  }
  return [usageRec, ...records]
}

function parseUser(rec: Obj, sessionId: string): ParsedRecord[] {
  const out: ParsedRecord[] = []
  const timestamp = str(rec.timestamp)
  const msg = isObj(rec.message) ? rec.message : null
  const content = msg ? msg.content : undefined
  const tur = isObj(rec.toolUseResult) ? rec.toolUseResult : null
  const interrupted = tur ? bool(tur.interrupted) : null

  const resultIds: string[] = []
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!isObj(block) || block.type !== 'tool_result') continue
      const id = str(block.tool_use_id)
      if (!id) continue
      resultIds.push(id)
      out.push({
        kind: 'tool_result',
        sessionId,
        toolUseId: id,
        isError: bool(block.is_error),
        interrupted,
        timestamp
      })
    }
  }

  const pd = isObj(rec.permissionDecision) ? rec.permissionDecision : null
  const decision = pd ? str(pd.decision) : null
  if (pd && (decision === 'accept' || decision === 'reject')) {
    const source = str(pd.source)
    out.push({
      kind: 'permission',
      sessionId,
      toolUseId: resultIds[0] ?? null,
      decision,
      source,
      humanRejected: source === 'user_reject',
      timestamp
    })
  }

  const uuid = str(rec.uuid)
  if (isTypedPrompt(rec) && typeof content === 'string' && uuid) {
    // Length only. The prompt text itself is never copied.
    out.push({
      kind: 'human_prompt',
      sessionId,
      uuid,
      timestamp,
      promptLengthChars: content.length,
      gitBranch: str(rec.gitBranch)
    })
  }
  return out
}

function parseCostState(rec: Obj, sessionId: string): CostStateRecord {
  return {
    kind: 'cost_state',
    sessionId,
    apiDurationMs: num(rec.totalAPIDuration),
    linesAdded: num(rec.totalLinesAdded),
    linesRemoved: num(rec.totalLinesRemoved),
    startTime: str(rec.startTime)
  }
}

/** The agent type and starting tool call from an agent-<id>.meta.json text; null when it is not a JSON object. */
export function parseAgentMeta(text: string): AgentMeta | null {
  try {
    const meta: unknown = JSON.parse(text)
    return isObj(meta) ? { agentType: str(meta.agentType), toolUseId: str(meta.toolUseId) } : null
  } catch {
    return null
  }
}

/** The description in an agent meta text, for display on demand only. The importer must not use it. */
export function parseAgentDescription(text: string): string | null {
  try {
    const meta: unknown = JSON.parse(text)
    return isObj(meta) ? str(meta.description)?.trim() || null : null
  } catch {
    return null
  }
}

/** Parses one JSONL line. Never throws. */
export function parseLine(line: string, ctx: ParseContext): ParseResult {
  try {
    return parseLineUnsafe(line, ctx)
  } catch (e) {
    return { kind: 'error', reason: `parser_exception:${e instanceof Error ? e.name : 'unknown'}` }
  }
}

function parseLineUnsafe(line: string, ctx: ParseContext): ParseResult {
  let rec: unknown
  try {
    rec = JSON.parse(line)
  } catch {
    return { kind: 'error', reason: 'invalid_json' }
  }
  if (!isObj(rec)) return { kind: 'error', reason: 'not_an_object' }
  const type = str(rec.type)
  if (!type) return { kind: 'error', reason: 'missing_type' }

  const ownSession = str(rec.sessionId) ?? str(rec.session_id)
  const sessionId = ownSession ?? ctx.sessionId
  const version = str(rec.version)
  const timestamp = str(rec.timestamp)
  const wrap = (records: ParsedRecord[]): ParseResult =>
    records.length === 0
      ? { kind: 'skipped', reason: `empty:${type}` }
      : {
          kind: 'parsed',
          version,
          sessionId,
          sessionMismatch: ownSession !== null && ownSession !== ctx.sessionId,
          records
        }
  const meta = (title: string | null): ParsedRecord => ({
    kind: 'session_meta',
    sessionId,
    cwd: str(rec.cwd),
    gitBranch: str(rec.gitBranch),
    entrypoint: str(rec.entrypoint),
    version,
    title,
    timestamp
  })

  switch (type) {
    case 'assistant':
      return wrap([meta(null), ...parseAssistant(rec, sessionId, ctx)])
    case 'user':
      return wrap([meta(null), ...parseUser(rec, sessionId)])
    case 'ai-title':
      return wrap([meta(str(rec.aiTitle))])
    case 'system':
      if (rec.subtype === 'turn_duration') {
        return wrap([
          {
            kind: 'turn_duration',
            sessionId,
            uuid: str(rec.uuid),
            parentUuid: str(rec.parentUuid),
            timestamp,
            durationMs: num(rec.durationMs),
            messageCount: num(rec.messageCount)
          }
        ])
      }
      if (rec.subtype === 'compact_boundary') {
        const uuid = str(rec.uuid)
        const cm = isObj(rec.compactMetadata) ? rec.compactMetadata : {}
        // Without a uuid a re-import could not tell it apart from another compaction.
        if (!uuid) return { kind: 'skipped', reason: 'compaction_without_uuid' }
        return wrap([
          {
            kind: 'compaction',
            sessionId,
            uuid,
            agentId: str(rec.agentId) ?? ctx.agentId ?? null,
            timestamp,
            trigger: str(cm.trigger),
            preTokens: num(cm.preTokens),
            postTokens: num(cm.postTokens)
          }
        ])
      }
      return { kind: 'skipped', reason: `ignored_system:${str(rec.subtype) ?? 'none'}` }
    case 'cost-state':
      return wrap([parseCostState(rec, sessionId)])
    case 'attachment':
    case 'last-prompt':
    case 'file-history-snapshot':
    case 'file-history-delta':
    case 'mode':
    case 'permission-mode':
    case 'atis-latch':
    case 'queue-operation':
    case 'api-request':
    case 'api-request-shape':
    case 'api-request-blob':
      return { kind: 'skipped', reason: `ignored:${type}` }
    default:
      return { kind: 'skipped', reason: `unknown_type:${type}` }
  }
}
