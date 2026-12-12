import type Database from 'better-sqlite3'

/** Named parameters of a prepared statement. */
type Params = Record<string, unknown>

export interface SourceRow {
  size_bytes: number
  mtime_ms: number
  bytes_read: number
  status: string
  error_count: number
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

export interface SessionActivity {
  ended_at: string | null
  started_at: string | null
}

/** Prepares every import statement once; the returned methods reuse them for each file and line. */
export function createImportWriter(db: Database.Database) {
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

  return {
    getSource: (path: string): SourceRow | undefined => stmt.getSource.get(path),
    insertSource: (p: Params): void => {
      stmt.insertSource.run(p)
    },
    checkpoint: (p: Params): void => {
      stmt.checkpoint.run(p)
    },
    finishSource: (p: Params): void => {
      stmt.finishSource.run(p)
    },
    failSource: (p: Params): void => {
      stmt.failSource.run(p)
    },
    ensureSession: (p: Params): void => {
      stmt.ensureSession.run(p)
    },
    updateSession: (p: Params): void => {
      stmt.updateSession.run(p)
    },
    updateCostState: (p: Params): void => {
      stmt.updateCostState.run(p)
    },
    sessionActivity: (sessionId: string): SessionActivity | undefined =>
      stmt.sessionActivity.get(sessionId),
    upsertMessage: (p: Params): void => {
      stmt.upsertMessage.run(p)
    },
    messageExists: (messageId: string): boolean => stmt.messageExists.get(messageId) !== undefined,
    upsertTool: (p: Params): void => {
      stmt.upsertTool.run(p)
    },
    toolResult: (p: Params): void => {
      stmt.toolResult.run(p)
    },
    permission: (p: Params): void => {
      stmt.permission.run(p)
    },
    insertTurn: (p: Params): void => {
      stmt.insertTurn.run(p)
    },
    /** Returns the number of turns updated (0 when no turn precedes the record). */
    turnDuration: (p: Params): number => stmt.turnDuration.run(p).changes,
    insertCompaction: (p: Params): void => {
      stmt.insertCompaction.run(p)
    },
    upsertRun: (p: Params): void => {
      stmt.upsertRun.run(p)
    },
    runLinked: (agentId: string): boolean => stmt.runLinked.get(agentId) !== undefined
  }
}
