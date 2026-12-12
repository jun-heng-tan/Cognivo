// Reads Claude Code history files (read-only) and upserts metrics into the store. No content is stored.
// Rules: .claude/skills/sqlite-data-layer/SKILL.md (Import). Format knowledge lives only in ./parser.
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { isDriftReason, isTestedVersion, parseAgentMeta, parseLine } from './parser'
import { cutoffFor, deleteSessions } from '@main/domains/retention'
import type { AgentMeta, CostStateRecord, FileKind, ParseContext, ParsedRecord } from './parser'

export interface ImportProgress {
  filesDone: number
  filesTotal: number
  bytesDone: number
  bytesTotal: number
}
export interface ImportOptions {
  /** Already-resolved READ folders (a snapshot at sync start), e.g. ~/.claude/projects. */
  sources: string[]
  /** Retention period in days, snapshot at start; null = Forever (no cutoff). */
  retentionDays: number | null
  /** Called when a source folder is missing or unreadable. It is skipped; never an error for the run. */
  onSourceSkipped?: (info: { index: number; code: string }) => void
  onProgress?: (p: ImportProgress) => void
  /** Lines per transaction. Default 500. */
  batchSize?: number
  /** Polled between batches and files. When true, the current batch is committed with its checkpoint and the run stops. */
  shouldCancel?: () => boolean
  /** Called when a file fails. Index is 0-based; code is a system error code if any. Never the file name. */
  onFileFailed?: (info: { index: number; code?: string; message: string }) => void
}
export interface ImportErrorEntry {
  file: string
  /** 1-based line within the part of the file read in this run (absolute when the file was read from 0). */
  line: number
  /** Absolute byte offset of the line start. */
  offset: number
  reason: string
}
export interface ImportSummary {
  filesSeen: number
  filesImported: number
  filesSkipped: number
  filesFailed: number
  /** Files not read because their mtime is before the retention cutoff (no source_files row). */
  filesExcluded: number
  /** Files imported in this run with a Claude Code version other than the tested 2.1.x. A count only. */
  filesUntestedVersion: number
  recordsParsed: number
  linesSkipped: Record<string, number>
  errorLineCount: number
  /** Capped at 100 entries. */
  errors: ImportErrorEntry[]
  sessionsUpserted: number
  /** Sessions written in this run; null when there are more than TOUCHED_SESSIONS_CAP (treat as "all"). */
  touchedSessionIds: string[] | null
  apiMessagesUpserted: number
  toolEventsUpserted: number
  turnsUpserted: number
  /** turn_duration records with no earlier turn in the same session to attach to. */
  turnDurationsUnlinked: number
  durationMs: number
  /** True when the run stopped early on request; a later run resumes from the checkpoints. */
  cancelled: boolean
}

const ERROR_CAP = 100
export const MAX_AGENT_META_BYTES = 256 * 1024

/** agent-<id>.jsonl → agent-<id>.meta.json in the same folder. */
export const agentMetaPath = (historyPath: string): string =>
  `${historyPath.slice(0, -'.jsonl'.length)}.meta.json`

export const TOUCHED_SESSIONS_CAP = 5000

export function defaultHistoryRoot(home: string = homedir()): string {
  return join(home, '.claude', 'projects')
}

interface SourceFile {
  path: string
  kind: FileKind
  sessionId: string
  agentId?: string
}

function listDirs(p: string): string[] {
  try {
    return readdirSync(p, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
  } catch {
    return []
  }
}
function listFiles(p: string, ext: string): string[] {
  try {
    return readdirSync(p, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(ext))
      .map((e) => e.name)
      .sort()
  } catch {
    return []
  }
}

/** Session files first, then subagent files, so a session row is owned by its own file where it exists. */
function discover(root: string): SourceFile[] {
  const main: SourceFile[] = []
  const subs: SourceFile[] = []
  for (const project of listDirs(root)) {
    const pdir = join(root, project)
    for (const f of listFiles(pdir, '.jsonl')) {
      main.push({ path: join(pdir, f), kind: 'session', sessionId: f.slice(0, -'.jsonl'.length) })
    }
    for (const sid of listDirs(pdir)) {
      const sdir = join(pdir, sid, 'subagents')
      for (const f of listFiles(sdir, '.jsonl')) {
        if (!f.startsWith('agent-')) continue
        subs.push({
          path: join(sdir, f),
          kind: 'subagent',
          sessionId: sid,
          agentId: f.slice('agent-'.length, -'.jsonl'.length)
        })
      }
    }
  }
  return [...main, ...subs]
}

/** The meta file beside a subagent's history file. */
function readAgentMeta(historyPath: string): AgentMeta | null {
  try {
    const path = agentMetaPath(historyPath)
    const st = statSync(path)
    if (!st.isFile() || st.size > MAX_AGENT_META_BYTES) return null
    return parseAgentMeta(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

interface SourceRow {
  size_bytes: number
  mtime_ms: number
  bytes_read: number
  status: string
  error_count: number
}

interface SessionAgg {
  cwd: string | null
  gitBranch: string | null
  entrypoint: string | null
  version: string | null
  title: string | null
  first: string | null
  last: string | null
}

// Token and count columns merged by MAX on conflict (streaming duplicates carry partial counts). When a duplicate raises
// any of them, or first fills a text input to the price (model, speed, inference_geo), the stored cost is cleared so the
// row is priced again. SET expressions see the OLD row values.
const MAX_MERGED_COLUMNS = [
  'input_tokens',
  'output_tokens',
  'cache_creation_tokens',
  'cache_read_tokens',
  'cache_creation_5m_tokens',
  'cache_creation_1h_tokens',
  'thinking_tokens',
  'web_search_requests',
  'web_fetch_requests'
]
const COALESCED_PRICE_COLUMNS = ['model', 'speed', 'inference_geo']
const PRICE_INPUT_CHANGED = [
  ...MAX_MERGED_COLUMNS.map(
    (c) => `(excluded.${c} IS NOT NULL AND (${c} IS NULL OR excluded.${c} > ${c}))`
  ),
  ...COALESCED_PRICE_COLUMNS.map((c) => `(${c} IS NULL AND excluded.${c} IS NOT NULL)`)
].join(' OR ')

export function importHistory(db: Database.Database, opts: ImportOptions): ImportSummary {
  const t0 = Date.now()
  const batchSize = opts.batchSize ?? 500
  const cutoff = cutoffFor(opts.retentionDays ?? null, t0)
  const summary: ImportSummary = {
    filesSeen: 0,
    filesImported: 0,
    filesSkipped: 0,
    filesFailed: 0,
    filesExcluded: 0,
    filesUntestedVersion: 0,
    recordsParsed: 0,
    linesSkipped: {},
    errorLineCount: 0,
    errors: [],
    sessionsUpserted: 0,
    touchedSessionIds: [],
    apiMessagesUpserted: 0,
    toolEventsUpserted: 0,
    turnsUpserted: 0,
    turnDurationsUnlinked: 0,
    durationMs: 0,
    cancelled: false
  }

  const files: SourceFile[] = []
  const seenPaths = new Set<string>()
  opts.sources.forEach((root, index) => {
    try {
      readdirSync(root)
    } catch (err) {
      const c = (err as NodeJS.ErrnoException).code
      opts.onSourceSkipped?.({
        index,
        code: typeof c === 'string' ? c.toLowerCase() : 'unreadable'
      })
      return
    }
    for (const f of discover(root)) {
      if (seenPaths.has(f.path)) continue
      seenPaths.add(f.path)
      files.push(f)
    }
  })
  summary.filesSeen = files.length
  const sizes = new Map<string, { size: number; mtime: number } | null>()
  let bytesTotal = 0
  for (const f of files) {
    try {
      const st = statSync(f.path)
      sizes.set(f.path, { size: st.size, mtime: Math.floor(st.mtimeMs) })
      bytesTotal += st.size
    } catch {
      sizes.set(f.path, null)
    }
  }

  const stmt = {
    getSource: db.prepare<[string], SourceRow>(
      'SELECT size_bytes, mtime_ms, bytes_read, status, error_count FROM source_files WHERE path = ?'
    ),
    insertSource: db.prepare(
      `INSERT OR IGNORE INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
       VALUES (@path, @kind, @sessionId, 0, 0, 0, 'ok', 0, @now)`
    ),
    checkpoint: db.prepare(
      'UPDATE source_files SET bytes_read = @bytesRead, error_count = @errorCount WHERE path = @path'
    ),
    finishSource: db.prepare(
      `UPDATE source_files SET kind = @kind, session_id = @sessionId, size_bytes = @size, mtime_ms = @mtime, bytes_read = @bytesRead,
         claude_version = COALESCE(@version, claude_version), status = @status, error_count = @errorCount,
         last_error = NULL, last_imported_at = @now WHERE path = @path`
    ),
    failSource: db.prepare(
      `UPDATE source_files SET status = 'error', last_error = @msg, last_imported_at = @now WHERE path = @path`
    ),
    ensureSession: db.prepare(
      'INSERT OR IGNORE INTO sessions (session_id, source_path) VALUES (@sessionId, @path)'
    ),
    updateSession: db.prepare(
      `UPDATE sessions SET
         cwd = COALESCE(@cwd, cwd), git_branch = COALESCE(@gitBranch, git_branch),
         entrypoint = COALESCE(@entrypoint, entrypoint), claude_version = COALESCE(@version, claude_version),
         title = COALESCE(@title, title),
         started_at = CASE WHEN @first IS NULL THEN started_at
                           WHEN started_at IS NULL OR @first < started_at THEN @first ELSE started_at END,
         ended_at = CASE WHEN @last IS NULL THEN ended_at
                         WHEN ended_at IS NULL OR @last > ended_at THEN @last ELSE ended_at END
       WHERE session_id = @sessionId`
    ),
    // cost-state carries cumulative session counters: keep the highest of each, and never let NULL overwrite a value.
    updateCostState: db.prepare(
      `UPDATE sessions SET
         measured_api_duration_ms = CASE WHEN @apiDurationMs IS NULL THEN measured_api_duration_ms
           WHEN measured_api_duration_ms IS NULL THEN @apiDurationMs
           ELSE MAX(measured_api_duration_ms, @apiDurationMs) END,
         measured_lines_added = CASE WHEN @linesAdded IS NULL THEN measured_lines_added
           WHEN measured_lines_added IS NULL THEN @linesAdded
           ELSE MAX(measured_lines_added, @linesAdded) END,
         measured_lines_removed = CASE WHEN @linesRemoved IS NULL THEN measured_lines_removed
           WHEN measured_lines_removed IS NULL THEN @linesRemoved
           ELSE MAX(measured_lines_removed, @linesRemoved) END,
         started_at = CASE WHEN @startTime IS NULL THEN started_at
                           WHEN started_at IS NULL OR @startTime < started_at THEN @startTime ELSE started_at END
       WHERE session_id = @sessionId`
    ),
    sessionActivity: db.prepare<[string], { ended_at: string | null; started_at: string | null }>(
      'SELECT ended_at, started_at FROM sessions WHERE session_id = ?'
    ),
    upsertMessage: db.prepare(
      `INSERT INTO api_messages (message_id, session_id, agent_id, model, occurred_at, input_tokens, output_tokens,
         cache_creation_5m_tokens, cache_creation_1h_tokens, cache_creation_tokens, cache_read_tokens,
         thinking_tokens, web_search_requests, web_fetch_requests, stop_reason, effort, skill, mcp_server,
         request_id, speed, service_tier, inference_geo, claude_version)
       VALUES (@messageId, @sessionId, @agentId, @model, @occurredAt, @input, @output, @cc5m, @cc1h, @cc,
         @cacheRead, @thinking, @webSearch, @webFetch, @stopReason, @effort, @skill, @mcpServer,
         @requestId, @speed, @serviceTier, @inferenceGeo, @claudeVersion)
       ON CONFLICT(message_id) DO UPDATE SET
         agent_id = COALESCE(agent_id, excluded.agent_id),
         model = COALESCE(model, excluded.model),
         input_tokens = CASE WHEN input_tokens IS NULL THEN excluded.input_tokens WHEN excluded.input_tokens IS NULL THEN input_tokens
           ELSE MAX(input_tokens, excluded.input_tokens) END,
         output_tokens = CASE WHEN output_tokens IS NULL THEN excluded.output_tokens WHEN excluded.output_tokens IS NULL THEN output_tokens
           ELSE MAX(output_tokens, excluded.output_tokens) END,
         cache_creation_tokens = CASE WHEN cache_creation_tokens IS NULL THEN excluded.cache_creation_tokens WHEN excluded.cache_creation_tokens IS NULL THEN cache_creation_tokens
           ELSE MAX(cache_creation_tokens, excluded.cache_creation_tokens) END,
         cache_read_tokens = CASE WHEN cache_read_tokens IS NULL THEN excluded.cache_read_tokens WHEN excluded.cache_read_tokens IS NULL THEN cache_read_tokens
           ELSE MAX(cache_read_tokens, excluded.cache_read_tokens) END,
         cache_creation_5m_tokens = CASE WHEN cache_creation_5m_tokens IS NULL THEN excluded.cache_creation_5m_tokens WHEN excluded.cache_creation_5m_tokens IS NULL THEN cache_creation_5m_tokens
           ELSE MAX(cache_creation_5m_tokens, excluded.cache_creation_5m_tokens) END,
         cache_creation_1h_tokens = CASE WHEN cache_creation_1h_tokens IS NULL THEN excluded.cache_creation_1h_tokens WHEN excluded.cache_creation_1h_tokens IS NULL THEN cache_creation_1h_tokens
           ELSE MAX(cache_creation_1h_tokens, excluded.cache_creation_1h_tokens) END,
         thinking_tokens = CASE WHEN thinking_tokens IS NULL THEN excluded.thinking_tokens WHEN excluded.thinking_tokens IS NULL THEN thinking_tokens
           ELSE MAX(thinking_tokens, excluded.thinking_tokens) END,
         web_search_requests = CASE WHEN web_search_requests IS NULL THEN excluded.web_search_requests WHEN excluded.web_search_requests IS NULL THEN web_search_requests
           ELSE MAX(web_search_requests, excluded.web_search_requests) END,
         web_fetch_requests = CASE WHEN web_fetch_requests IS NULL THEN excluded.web_fetch_requests WHEN excluded.web_fetch_requests IS NULL THEN web_fetch_requests
           ELSE MAX(web_fetch_requests, excluded.web_fetch_requests) END,
         request_id = COALESCE(request_id, excluded.request_id),
         speed = COALESCE(speed, excluded.speed),
         service_tier = COALESCE(service_tier, excluded.service_tier),
         inference_geo = COALESCE(inference_geo, excluded.inference_geo),
         claude_version = COALESCE(claude_version, excluded.claude_version),
         stop_reason = COALESCE(stop_reason, excluded.stop_reason),
         effort = COALESCE(effort, excluded.effort),
         skill = COALESCE(skill, excluded.skill),
         mcp_server = COALESCE(mcp_server, excluded.mcp_server),
         cost_status = CASE WHEN ${PRICE_INPUT_CHANGED} THEN NULL ELSE cost_status END,
         derived_cost_micro_usd = CASE WHEN ${PRICE_INPUT_CHANGED} THEN NULL ELSE derived_cost_micro_usd END`
    ),
    upsertTool: db.prepare(
      `INSERT INTO tool_events (tool_use_id, message_id, session_id, agent_id, tool_name, occurred_at, file_path_hash, skill_name)
       VALUES (@toolUseId, @messageId, @sessionId, @agentId, @toolName, @occurredAt, @hash, @skillName)
       ON CONFLICT(tool_use_id) DO UPDATE SET
         agent_id = COALESCE(agent_id, excluded.agent_id),
         occurred_at = COALESCE(occurred_at, excluded.occurred_at),
         file_path_hash = COALESCE(file_path_hash, excluded.file_path_hash),
         skill_name = COALESCE(skill_name, excluded.skill_name)`
    ),
    toolResult: db.prepare(
      `UPDATE tool_events SET is_error = COALESCE(@isError, is_error), interrupted = COALESCE(@interrupted, interrupted)
       WHERE tool_use_id = @toolUseId`
    ),
    permission: db.prepare(
      `UPDATE tool_events SET permission_decision = @decision, permission_source = COALESCE(@source, permission_source),
         human_rejected = @humanRejected WHERE tool_use_id = @toolUseId`
    ),
    messageExists: db.prepare<[string], { 1: number }>(
      'SELECT 1 FROM api_messages WHERE message_id = ?'
    ),
    insertTurn: db.prepare(
      `INSERT INTO turns (turn_id, session_id, prompted_at, prompt_length_chars, git_branch)
       VALUES (@turnId, @sessionId, @at, @len, @gitBranch)
       ON CONFLICT(turn_id) DO UPDATE SET
         prompt_length_chars = COALESCE(prompt_length_chars, excluded.prompt_length_chars),
         git_branch = COALESCE(git_branch, excluded.git_branch)`
    ),
    // parentUuid of a turn_duration points at an assistant record, so attach to the latest turn in the
    // same session prompted at or before the record's timestamp (ties: later insertion).
    turnDuration: db.prepare(
      `UPDATE turns SET duration_ms = COALESCE(@durationMs, duration_ms), message_count = COALESCE(@messageCount, message_count)
       WHERE turn_id = (
         SELECT turn_id FROM turns WHERE session_id = @sessionId AND prompted_at <= @at
         ORDER BY prompted_at DESC, rowid DESC LIMIT 1
       )`
    ),
    // The turn it happened in: the latest one prompted at or before it, as for turnDuration.
    insertCompaction: db.prepare(
      `INSERT INTO compactions (compaction_id, session_id, agent_id, turn_id, occurred_at, trigger, pre_tokens, post_tokens)
       VALUES (@id, @sessionId, @agentId,
         (SELECT turn_id FROM turns WHERE session_id = @sessionId AND prompted_at <= @at
          ORDER BY prompted_at DESC, rowid DESC LIMIT 1),
         @at, @trigger, @preTokens, @postTokens)
       ON CONFLICT(compaction_id) DO NOTHING`
    ),
    // Only for a stored session: a subagent file with no usable record creates none.
    upsertRun: db.prepare(
      `INSERT INTO subagent_runs (agent_id, session_id, agent_type, tool_use_id)
       SELECT @agentId, session_id, @agentType, @toolUseId FROM sessions WHERE session_id = @sessionId
       ON CONFLICT(agent_id) DO UPDATE SET
         agent_type = COALESCE(agent_type, excluded.agent_type),
         tool_use_id = COALESCE(tool_use_id, excluded.tool_use_id)`
    ),
    runLinked: db.prepare<[string], { 1: number }>(
      'SELECT 1 FROM subagent_runs WHERE agent_id = ? AND tool_use_id IS NOT NULL'
    )
  }

  // Keys seen in this run, for the "upserted" counts (rerunning the same data counts the same rows).
  const seenSessions = new Set<string>()
  const seenMessages = new Set<string>()
  const seenTools = new Set<string>()
  const seenTurns = new Set<string>()

  let bytesDone = 0
  let filesDone = 0
  const progress = (): void =>
    opts.onProgress?.({ filesDone, filesTotal: files.length, bytesDone, bytesTotal })

  const cancelRequested = (): boolean => opts.shouldCancel?.() === true

  for (const f of files) {
    if (cancelRequested()) {
      summary.cancelled = true
      break
    }
    const st = sizes.get(f.path)
    const row = stmt.getSource.get(f.path)
    try {
      if (!st) throw new Error('cannot stat file')
      if (cutoff && st.mtime < cutoff.ms) {
        // Old file: not read, no source_files row (so a longer period re-imports it if still on disk).
        summary.filesExcluded++
        bytesDone += st.size
        filesDone++
        progress()
        continue
      }
      if (
        row &&
        row.status !== 'error' &&
        row.size_bytes === st.size &&
        row.mtime_ms === st.mtime
      ) {
        // The meta file can arrive after its history file was read.
        if (f.agentId !== undefined && !stmt.runLinked.get(f.agentId)) importRun(f, f.agentId)
        summary.filesSkipped++
        bytesDone += st.size
        filesDone++
        progress()
        continue
      }
      const restart = !row || st.size < row.size_bytes || st.size < row.bytes_read
      const start = restart ? 0 : row.bytes_read
      const baseErrors = restart || !row ? 0 : row.error_count
      bytesDone += start
      const completed = importFile(f, st, start, baseErrors, row?.status === 'partial' && !restart)
      if (!completed) {
        summary.cancelled = true
        break
      }
      summary.filesImported++
      if (cutoff) {
        // Touched but old: the file was recent but the session's last activity is before the cutoff.
        const sess = stmt.sessionActivity.get(f.sessionId)
        const last = sess ? (sess.ended_at ?? sess.started_at) : null
        if (last !== null && last < cutoff.iso) {
          deleteSessions(db, [f.sessionId])
          if (seenSessions.delete(f.sessionId)) summary.sessionsUpserted--
        }
      }
    } catch (e) {
      summary.filesFailed++
      const ec = (e as { code?: unknown } | null)?.code
      const msg = e instanceof Error ? e.message : 'unknown error'
      opts.onFileFailed?.({
        index: filesDone,
        message: msg,
        code: typeof ec === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(ec) ? ec : undefined
      })
      stmt.insertSource.run({
        path: f.path,
        kind: f.kind,
        sessionId: f.sessionId,
        now: new Date().toISOString()
      })
      stmt.failSource.run({ path: f.path, msg, now: new Date().toISOString() })
    }
    filesDone++
    progress()
  }

  /** Stores the run; a missing or unreadable meta file leaves its type and link NULL. */
  function importRun(f: SourceFile, agentId: string): void {
    const meta = readAgentMeta(f.path)
    stmt.upsertRun.run({
      agentId,
      sessionId: f.sessionId,
      agentType: meta?.agentType ?? null,
      toolUseId: meta?.toolUseId ?? null
    })
  }

  function importFile(
    f: SourceFile,
    st: { size: number; mtime: number },
    start: number,
    baseErrors: number,
    wasPartial: boolean
  ): boolean {
    const now = new Date().toISOString()
    stmt.insertSource.run({ path: f.path, kind: f.kind, sessionId: f.sessionId, now })
    const ctx: ParseContext = { fileKind: f.kind, sessionId: f.sessionId, agentId: f.agentId }
    let errorCount = baseErrors
    let version: string | null = null
    // Format drift (unknown record types, parser crashes). Sticky when a partial file is resumed.
    let drift = wasPartial
    let untestedVersion = false
    let consumed = start
    let cancelled = false

    // Batch state, flushed in one transaction together with the checkpoint.
    let pending: { text: string; offset: number; end: number }[] = []
    let lineNo = 0
    const sessionAggs = new Map<string, SessionAgg>()
    const costs: CostStateRecord[] = []

    const aggFor = (sid: string): SessionAgg => {
      let a = sessionAggs.get(sid)
      if (!a) {
        a = {
          cwd: null,
          gitBranch: null,
          entrypoint: null,
          version: null,
          title: null,
          first: null,
          last: null
        }
        sessionAggs.set(sid, a)
        if (!seenSessions.has(sid)) {
          seenSessions.add(sid)
          summary.sessionsUpserted++
        }
        stmt.ensureSession.run({ sessionId: sid, path: f.path })
      }
      return a
    }
    const touch = (a: SessionAgg, ts: string | null): void => {
      if (!ts) return
      if (a.first === null || ts < a.first) a.first = ts
      if (a.last === null || ts > a.last) a.last = ts
    }

    const handle = (r: ParsedRecord): void => {
      switch (r.kind) {
        case 'session_meta': {
          const a = aggFor(r.sessionId)
          a.cwd = r.cwd ?? a.cwd
          a.gitBranch = r.gitBranch ?? a.gitBranch
          a.entrypoint = r.entrypoint ?? a.entrypoint
          a.version = r.version ?? a.version
          a.title = r.title ?? a.title
          touch(a, r.timestamp)
          break
        }
        case 'api_usage': {
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            bump('api_message_missing_timestamp')
            break
          }
          // Absent source values are stored as NULL, never 0 or a guessed model.
          stmt.upsertMessage.run({
            messageId: r.messageId,
            sessionId: r.sessionId,
            agentId: r.agentId,
            model: r.model,
            occurredAt: r.timestamp,
            input: r.inputTokens,
            output: r.outputTokens,
            cc5m: r.cacheCreation5mTokens,
            cc1h: r.cacheCreation1hTokens,
            cc: r.cacheCreationTokens,
            cacheRead: r.cacheReadTokens,
            thinking: r.thinkingTokens,
            webSearch: r.webSearchRequests,
            webFetch: r.webFetchRequests,
            stopReason: r.stopReason,
            effort: r.effort,
            skill: r.attributionSkill,
            mcpServer: r.mcpServer,
            requestId: r.requestId,
            speed: r.speed,
            serviceTier: r.serviceTier,
            inferenceGeo: r.inferenceGeo,
            claudeVersion: version
          })
          seenMessages.add(r.messageId)
          break
        }
        case 'tool_use': {
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.messageId || !stmt.messageExists.get(r.messageId)) {
            bump('tool_use_without_message')
            break
          }
          stmt.upsertTool.run({
            toolUseId: r.toolUseId,
            messageId: r.messageId,
            sessionId: r.sessionId,
            agentId: r.agentId,
            toolName: r.toolName,
            occurredAt: r.timestamp,
            hash: r.filePathHash,
            skillName: r.skillName
          })
          seenTools.add(r.toolUseId)
          break
        }
        case 'tool_result':
          touch(aggFor(r.sessionId), r.timestamp)
          stmt.toolResult.run({
            toolUseId: r.toolUseId,
            isError: r.isError === null ? null : r.isError ? 1 : 0,
            interrupted: r.interrupted === null ? null : r.interrupted ? 1 : 0
          })
          break
        case 'permission':
          touch(aggFor(r.sessionId), r.timestamp)
          if (r.toolUseId) {
            stmt.permission.run({
              toolUseId: r.toolUseId,
              decision: r.decision,
              source: r.source,
              humanRejected: r.humanRejected ? 1 : 0
            })
          }
          break
        case 'human_prompt':
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            bump('turn_missing_timestamp')
            break
          }
          stmt.insertTurn.run({
            turnId: r.uuid,
            sessionId: r.sessionId,
            at: r.timestamp,
            len: r.promptLengthChars,
            gitBranch: r.gitBranch
          })
          seenTurns.add(r.uuid)
          break
        case 'turn_duration':
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            summary.turnDurationsUnlinked++
            break
          }
          if (
            stmt.turnDuration.run({
              sessionId: r.sessionId,
              at: r.timestamp,
              durationMs: r.durationMs,
              messageCount: r.messageCount
            }).changes === 0
          )
            summary.turnDurationsUnlinked++
          break
        case 'compaction':
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            bump('compaction_missing_timestamp')
            break
          }
          stmt.insertCompaction.run({
            id: r.uuid,
            sessionId: r.sessionId,
            agentId: r.agentId,
            at: r.timestamp,
            trigger: r.trigger,
            preTokens: r.preTokens,
            postTokens: r.postTokens
          })
          break
        case 'cost_state':
          aggFor(r.sessionId)
          costs.push(r)
          break
      }
    }
    const bump = (reason: string): void => {
      summary.linesSkipped[reason] = (summary.linesSkipped[reason] ?? 0) + 1
    }

    const processBatch = db.transaction((batch: typeof pending) => {
      for (const l of batch) {
        lineNo++
        if (l.text.trim() === '') continue
        const res = parseLine(l.text, ctx)
        if (res.kind === 'error') {
          if (isDriftReason(res.reason)) drift = true
          errorCount++
          summary.errorLineCount++
          if (summary.errors.length < ERROR_CAP) {
            summary.errors.push({
              file: f.path,
              line: lineNo,
              offset: l.offset,
              reason: res.reason
            })
          }
          continue
        }
        if (res.kind === 'skipped') {
          if (isDriftReason(res.reason)) drift = true
          bump(res.reason)
          continue
        }
        summary.recordsParsed += res.records.length
        if (res.version) {
          version = res.version
          if (!isTestedVersion(res.version)) untestedVersion = true
        }
        for (const r of res.records) handle(r)
      }
      for (const [sessionId, a] of sessionAggs) {
        stmt.updateSession.run({ sessionId, ...a })
      }
      sessionAggs.clear()
      for (const c of costs) {
        stmt.updateCostState.run({
          sessionId: c.sessionId,
          apiDurationMs: c.apiDurationMs,
          linesAdded: c.linesAdded,
          linesRemoved: c.linesRemoved,
          startTime: c.startTime
        })
      }
      costs.length = 0
      consumed = batch[batch.length - 1].end
      stmt.checkpoint.run({ path: f.path, bytesRead: consumed, errorCount })
    })

    const bytesBefore = bytesDone
    const flush = (): void => {
      if (pending.length === 0) return
      const batch = pending
      pending = []
      processBatch(batch)
      bytesDone = bytesBefore + (consumed - start)
      progress()
    }

    // Read in 1 MiB chunks (bounded memory). Only complete lines are consumed: a trailing partial line stays
    // unread and the checkpoint stops at the last newline. Reads stop at the size seen by stat.
    if (st.size > start) {
      const fd = openSync(f.path, 'r')
      try {
        const chunk = Buffer.allocUnsafe(1 << 20)
        let carry: Buffer = Buffer.alloc(0)
        let pos = start
        let carryOffset = start
        read: while (pos < st.size) {
          const n = readSync(fd, chunk, 0, Math.min(chunk.length, st.size - pos), pos)
          if (n <= 0) break
          pos += n
          const buf = carry.length
            ? Buffer.concat([carry, chunk.subarray(0, n)])
            : chunk.subarray(0, n)
          let from = 0
          let nl: number
          while ((nl = buf.indexOf(0x0a, from)) !== -1) {
            pending.push({
              text: buf.toString('utf8', from, nl),
              offset: carryOffset + from,
              end: carryOffset + nl + 1
            })
            from = nl + 1
            if (pending.length >= batchSize) {
              flush()
              if (cancelRequested()) {
                cancelled = true
                pending = []
                break read
              }
            }
          }
          carryOffset += from
          carry = Buffer.from(buf.subarray(from))
        }
        if (!cancelled) flush()
      } finally {
        closeSync(fd)
      }
    }

    // Cancelled: batches so far are committed with their checkpoints; leave the source row as is so a
    // later run resumes from bytes_read.
    if (cancelled) return false

    const finish = db.transaction(() => {
      stmt.finishSource.run({
        path: f.path,
        kind: f.kind,
        sessionId: f.sessionId,
        size: st.size,
        mtime: st.mtime,
        bytesRead: consumed,
        version,
        status: drift ? 'partial' : 'ok',
        errorCount,
        now: new Date().toISOString()
      })
      if (f.agentId !== undefined) importRun(f, f.agentId)
    })
    finish()
    if (untestedVersion) summary.filesUntestedVersion++
    bytesDone = bytesBefore + (st.size - start)
    return true
  }

  summary.apiMessagesUpserted = seenMessages.size
  summary.toolEventsUpserted = seenTools.size
  summary.turnsUpserted = seenTurns.size
  summary.touchedSessionIds = seenSessions.size > TOUCHED_SESSIONS_CAP ? null : [...seenSessions]
  summary.durationMs = Date.now() - t0
  return summary
}
