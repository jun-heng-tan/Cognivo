// Drizzle schema: the single source of truth for the database. SQL migrations are generated from it (npm run db:generate).
//
// Imported (copied from Claude Code history; re-import may replace):
//   source_files, sessions, api_messages, tool_events, turns, subagent_runs, compactions
// Derived (computed by the analysis engine; rebuildable):
//   session_metrics, usage_rollup
// User (entered by the user; never written by import or recompute, removed with their session):
//   projects, tasks, tags, task_types, session_labels, session_tags, session_task_types
//
// Conventions: money = integer micro-dollars; times = ISO-8601 UTC TEXT; booleans = INTEGER CHECK (0,1);
// enums via CHECK; NULL means "not available" (never 0 for unknown); source ids are natural primary keys.
import { sql } from 'drizzle-orm'
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex
} from 'drizzle-orm/sqlite-core'

// Imported: one row per history file read, so import can skip unchanged files and resume from bytes_read.
export const sourceFiles = sqliteTable(
  'source_files',
  {
    path: text('path').primaryKey(),
    kind: text('kind').notNull(),
    // The session this file belongs to (main file: its name; subagent file: its parent directory). NULL when unknown.
    sessionId: text('session_id'),
    sizeBytes: integer('size_bytes').notNull(),
    mtimeMs: integer('mtime_ms').notNull(),
    bytesRead: integer('bytes_read').notNull(),
    claudeVersion: text('claude_version'),
    status: text('status').notNull(),
    errorCount: integer('error_count').notNull(),
    lastError: text('last_error'),
    lastImportedAt: text('last_imported_at').notNull()
  },
  (t) => [
    check('source_files_kind_check', sql`${t.kind} IN ('session', 'subagent', 'meta')`),
    check('source_files_status_check', sql`${t.status} IN ('ok', 'partial', 'error')`),
    index('source_files_session_id_idx').on(t.sessionId)
  ]
)

// Imported: one row per Claude Code session with its measured totals, for session lists and cost cross-checks.
export const sessions = sqliteTable(
  'sessions',
  {
    sessionId: text('session_id').primaryKey(),
    cwd: text('cwd'),
    gitBranch: text('git_branch'),
    entrypoint: text('entrypoint'),
    claudeVersion: text('claude_version'),
    title: text('title'),
    startedAt: text('started_at'),
    endedAt: text('ended_at'),
    measuredApiDurationMs: integer('measured_api_duration_ms'),
    measuredLinesAdded: integer('measured_lines_added'),
    measuredLinesRemoved: integer('measured_lines_removed'),
    // Plain text, no foreign key: removing a source_files row must never delete a session.
    sourcePath: text('source_path').notNull()
  },
  (t) => [
    index('sessions_started_at_idx').on(t.startedAt),
    index('sessions_ended_at_idx').on(t.endedAt),
    index('sessions_source_path_idx').on(t.sourcePath)
  ]
)

// Imported: one row per deduplicated API response (by message id) with token usage, the base for cost and skill attribution.
// Token counts and model are NULL when the source has none (never 0 or a guessed model); a later duplicate may fill a NULL
// and token counts merge with MAX (streaming duplicates carry partial counts).
export const apiMessages = sqliteTable(
  'api_messages',
  {
    messageId: text('message_id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    agentId: text('agent_id'),
    model: text('model'),
    occurredAt: text('occurred_at').notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheCreation5mTokens: integer('cache_creation_5m_tokens'),
    cacheCreation1hTokens: integer('cache_creation_1h_tokens'),
    cacheCreationTokens: integer('cache_creation_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    thinkingTokens: integer('thinking_tokens'),
    webSearchRequests: integer('web_search_requests'),
    webFetchRequests: integer('web_fetch_requests'),
    stopReason: text('stop_reason'),
    effort: text('effort'),
    skill: text('skill'),
    mcpServer: text('mcp_server'),
    requestId: text('request_id'),
    speed: text('speed'),
    serviceTier: text('service_tier'),
    inferenceGeo: text('inference_geo'),
    claudeVersion: text('claude_version'),
    // Pricing result (derived from the price list). NULL cost_status = not priced yet; cost is NULL when unknown, never 0.
    pricedModel: text('priced_model'),
    costStatus: text('cost_status'),
    derivedCostMicroUsd: integer('derived_cost_micro_usd')
  },
  (t) => [
    check(
      'api_messages_cost_status_check',
      sql`${t.costStatus} IN ('priced', 'fallback', 'unpriced', 'incomplete')`
    ),
    index('api_messages_cost_status_idx').on(t.costStatus),
    index('api_messages_session_id_idx').on(t.sessionId),
    index('api_messages_occurred_at_idx').on(t.occurredAt),
    index('api_messages_model_idx').on(t.model)
  ]
)

// Imported: one row per tool call (no content, no raw paths) to derive errors, rejections, interruptions and rework.
export const toolEvents = sqliteTable(
  'tool_events',
  {
    toolUseId: text('tool_use_id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => apiMessages.messageId, { onDelete: 'cascade' }),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    agentId: text('agent_id'),
    toolName: text('tool_name').notNull(),
    occurredAt: text('occurred_at'),
    isError: integer('is_error'),
    interrupted: integer('interrupted'),
    permissionDecision: text('permission_decision'),
    permissionSource: text('permission_source'),
    humanRejected: integer('human_rejected'),
    filePathHash: text('file_path_hash'),
    // The Skill tool's skill name only, never its arguments. NULL for every other tool.
    skillName: text('skill_name')
  },
  (t) => [
    check('tool_events_is_error_bool', sql`${t.isError} IN (0, 1)`),
    check('tool_events_interrupted_bool', sql`${t.interrupted} IN (0, 1)`),
    check('tool_events_human_rejected_bool', sql`${t.humanRejected} IN (0, 1)`),
    check(
      'tool_events_permission_decision_check',
      sql`${t.permissionDecision} IN ('accept', 'reject')`
    ),
    index('tool_events_session_id_idx').on(t.sessionId),
    index('tool_events_message_id_idx').on(t.messageId),
    index('tool_events_tool_name_idx').on(t.toolName),
    index('tool_events_file_path_hash_idx').on(t.filePathHash)
  ]
)

// Imported: one row per user prompt (metadata only, no text) to measure turn length and duration.
export const turns = sqliteTable(
  'turns',
  {
    turnId: text('turn_id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    promptedAt: text('prompted_at').notNull(),
    promptLengthChars: integer('prompt_length_chars'),
    gitBranch: text('git_branch'),
    durationMs: integer('duration_ms'),
    messageCount: integer('message_count')
  },
  (t) => [
    index('turns_session_id_idx').on(t.sessionId),
    index('turns_prompted_at_idx').on(t.promptedAt)
  ]
)

// Imported: one row per subagent run, from its history file and agent-<id>.meta.json (the description is never stored).
// tool_use_id is the Agent call that started the run: plain text, no foreign key, because that call may be missing.
export const subagentRuns = sqliteTable(
  'subagent_runs',
  {
    agentId: text('agent_id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    agentType: text('agent_type'),
    toolUseId: text('tool_use_id')
  },
  (t) => [index('subagent_runs_session_id_idx').on(t.sessionId)]
)

// Imported: one row per compaction (the record's uuid), never its summary text. turn_id is the turn it happened in.
export const compactions = sqliteTable(
  'compactions',
  {
    compactionId: text('compaction_id').primaryKey(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    agentId: text('agent_id'),
    turnId: text('turn_id').references(() => turns.turnId, { onDelete: 'set null' }),
    occurredAt: text('occurred_at').notNull(),
    trigger: text('trigger'),
    preTokens: integer('pre_tokens'),
    postTokens: integer('post_tokens')
  },
  (t) => [
    index('compactions_session_id_idx').on(t.sessionId),
    index('compactions_turn_id_idx').on(t.turnId)
  ]
)

// Derived: one token, cost and signal summary per session, recomputed from imported data; NULL counts carry a reason.
// The total_*_tokens columns are NULL when any message lacks that count. cost_micro_usd sums priced and fallback
// message costs (NULL when none is priced, with cost_reason); uncosted_message_count counts unpriced or incomplete
// messages left out of it. error_count is the number of errored tool calls.
export const sessionMetrics = sqliteTable(
  'session_metrics',
  {
    sessionId: text('session_id')
      .primaryKey()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    totalInputTokens: integer('total_input_tokens'),
    totalOutputTokens: integer('total_output_tokens'),
    totalCacheReadTokens: integer('total_cache_read_tokens'),
    totalCacheCreationTokens: integer('total_cache_creation_tokens'),
    costMicroUsd: integer('cost_micro_usd'),
    costSubagentMicroUsd: integer('cost_subagent_micro_usd'),
    costReason: text('cost_reason'),
    uncostedMessageCount: integer('uncosted_message_count').notNull().default(0),
    turnCount: integer('turn_count'),
    errorCount: integer('error_count'),
    errorCountReason: text('error_count_reason'),
    humanRejectCount: integer('human_reject_count'),
    humanRejectCountReason: text('human_reject_count_reason'),
    interruptionCount: integer('interruption_count'),
    interruptionCountReason: text('interruption_count_reason'),
    reworkCount: integer('rework_count'),
    reworkCountReason: text('rework_count_reason'),
    healthGroup: text('health_group'),
    healthReason: text('health_reason'),
    computedAt: text('computed_at').notNull()
  },
  (t) => [
    check(
      'session_metrics_health_group_check',
      sql`${t.healthGroup} IN ('smooth', 'mixed', 'rough')`
    ),
    check(
      'session_metrics_cost_reason_check',
      sql`${t.costReason} IN ('no_usage', 'unpriced', 'incomplete', 'pricing_unavailable')`
    ),
    index('session_metrics_cost_idx').on(t.costMicroUsd),
    index('session_metrics_error_count_idx').on(t.errorCount)
  ]
)

// Derived: one row per (UTC hour, session, model) with token sums, rebuilt from api_messages.
// Token sums are NULL when every contributing message is NULL for that field.
export const usageRollup = sqliteTable(
  'usage_rollup',
  {
    hourStart: text('hour_start').notNull(),
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    modelKey: text('model_key').notNull(),
    requestCount: integer('request_count').notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheCreationTokens: integer('cache_creation_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    costMicroUsd: integer('cost_micro_usd'),
    unpricedCount: integer('unpriced_count').notNull().default(0),
    incompleteCount: integer('incomplete_count').notNull().default(0),
    computedAt: text('computed_at').notNull()
  },
  (t) => [
    primaryKey({ columns: [t.hourStart, t.sessionId, t.modelKey] }),
    index('usage_rollup_hour_start_idx').on(t.hourStart),
    index('usage_rollup_session_id_idx').on(t.sessionId)
  ]
)

// User: label names. Names are unique ignoring case; a name no session uses is pruned (sessions/labels.ts)
// unless kept = 1, set only when the user adds it in Settings → Labels.
export const projects = sqliteTable(
  'projects',
  {
    projectId: integer('project_id').primaryKey(),
    name: text('name').notNull(),
    kept: integer('kept').notNull().default(0)
  },
  (t) => [
    uniqueIndex('projects_name_unique').on(sql`${t.name} COLLATE NOCASE`),
    check('projects_kept_check', sql`${t.kept} IN (0, 1)`)
  ]
)

export const tasks = sqliteTable(
  'tasks',
  {
    taskId: integer('task_id').primaryKey(),
    name: text('name').notNull(),
    kept: integer('kept').notNull().default(0)
  },
  (t) => [
    uniqueIndex('tasks_name_unique').on(sql`${t.name} COLLATE NOCASE`),
    check('tasks_kept_check', sql`${t.kept} IN (0, 1)`)
  ]
)

export const tags = sqliteTable(
  'tags',
  {
    tagId: integer('tag_id').primaryKey(),
    name: text('name').notNull(),
    kept: integer('kept').notNull().default(0)
  },
  (t) => [
    uniqueIndex('tags_name_unique').on(sql`${t.name} COLLATE NOCASE`),
    check('tags_kept_check', sql`${t.kept} IN (0, 1)`)
  ]
)

export const taskTypes = sqliteTable(
  'task_types',
  {
    taskTypeId: integer('task_type_id').primaryKey(),
    name: text('name').notNull(),
    kept: integer('kept').notNull().default(0)
  },
  (t) => [
    uniqueIndex('task_types_name_unique').on(sql`${t.name} COLLATE NOCASE`),
    check('task_types_kept_check', sql`${t.kept} IN (0, 1)`)
  ]
)

// User: one row per session with what the user set. Created with the folder's project after import; a sync never
// updates it. title_override wins over sessions.title; rating is NULL for "Not rated" (never 0).
export const sessionLabels = sqliteTable(
  'session_labels',
  {
    sessionId: text('session_id')
      .primaryKey()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    titleOverride: text('title_override'),
    projectId: integer('project_id')
      .notNull()
      .references(() => projects.projectId, { onDelete: 'restrict' }),
    taskId: integer('task_id').references(() => tasks.taskId, { onDelete: 'set null' }),
    rating: integer('rating'),
    ratingNote: text('rating_note'),
    updatedAt: text('updated_at')
  },
  (t) => [
    check('session_labels_rating_check', sql`${t.rating} BETWEEN 1 AND 5`),
    index('session_labels_project_id_idx').on(t.projectId),
    index('session_labels_task_id_idx').on(t.taskId),
    index('session_labels_rating_idx').on(t.rating)
  ]
)

export const sessionTags = sqliteTable(
  'session_tags',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.tagId, { onDelete: 'cascade' })
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.tagId] }),
    index('session_tags_tag_id_idx').on(t.tagId)
  ]
)

export const sessionTaskTypes = sqliteTable(
  'session_task_types',
  {
    sessionId: text('session_id')
      .notNull()
      .references(() => sessions.sessionId, { onDelete: 'cascade' }),
    taskTypeId: integer('task_type_id')
      .notNull()
      .references(() => taskTypes.taskTypeId, { onDelete: 'cascade' })
  },
  (t) => [
    primaryKey({ columns: [t.sessionId, t.taskTypeId] }),
    index('session_task_types_task_type_id_idx').on(t.taskTypeId)
  ]
)
