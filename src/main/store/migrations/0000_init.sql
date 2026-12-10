CREATE TABLE `api_messages` (
	`message_id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`agent_id` text,
	`model` text,
	`occurred_at` text NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cache_creation_5m_tokens` integer,
	`cache_creation_1h_tokens` integer,
	`cache_creation_tokens` integer,
	`cache_read_tokens` integer,
	`thinking_tokens` integer,
	`web_search_requests` integer,
	`web_fetch_requests` integer,
	`stop_reason` text,
	`effort` text,
	`skill` text,
	`mcp_server` text,
	`request_id` text,
	`speed` text,
	`service_tier` text,
	`inference_geo` text,
	`claude_version` text,
	`priced_model` text,
	`cost_status` text,
	`derived_cost_micro_usd` integer,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "api_messages_cost_status_check" CHECK("api_messages"."cost_status" IN ('priced', 'fallback', 'unpriced', 'incomplete'))
);
--> statement-breakpoint
CREATE INDEX `api_messages_cost_status_idx` ON `api_messages` (`cost_status`);--> statement-breakpoint
CREATE INDEX `api_messages_session_id_idx` ON `api_messages` (`session_id`);--> statement-breakpoint
CREATE INDEX `api_messages_occurred_at_idx` ON `api_messages` (`occurred_at`);--> statement-breakpoint
CREATE INDEX `api_messages_model_idx` ON `api_messages` (`model`);--> statement-breakpoint
CREATE TABLE `compactions` (
	`compaction_id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`agent_id` text,
	`turn_id` text,
	`occurred_at` text NOT NULL,
	`trigger` text,
	`pre_tokens` integer,
	`post_tokens` integer,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`turn_id`) REFERENCES `turns`(`turn_id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `compactions_session_id_idx` ON `compactions` (`session_id`);--> statement-breakpoint
CREATE INDEX `compactions_turn_id_idx` ON `compactions` (`turn_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`project_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kept` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "projects_kept_check" CHECK("projects"."kept" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_name_unique` ON `projects` ("name" COLLATE NOCASE);--> statement-breakpoint
CREATE TABLE `session_labels` (
	`session_id` text PRIMARY KEY NOT NULL,
	`title_override` text,
	`project_id` integer NOT NULL,
	`task_id` integer,
	`rating` integer,
	`rating_note` text,
	`updated_at` text,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`project_id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`task_id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "session_labels_rating_check" CHECK("session_labels"."rating" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE INDEX `session_labels_project_id_idx` ON `session_labels` (`project_id`);--> statement-breakpoint
CREATE INDEX `session_labels_task_id_idx` ON `session_labels` (`task_id`);--> statement-breakpoint
CREATE INDEX `session_labels_rating_idx` ON `session_labels` (`rating`);--> statement-breakpoint
CREATE TABLE `session_metrics` (
	`session_id` text PRIMARY KEY NOT NULL,
	`total_input_tokens` integer,
	`total_output_tokens` integer,
	`total_cache_read_tokens` integer,
	`total_cache_creation_tokens` integer,
	`cost_micro_usd` integer,
	`cost_subagent_micro_usd` integer,
	`cost_reason` text,
	`uncosted_message_count` integer DEFAULT 0 NOT NULL,
	`turn_count` integer,
	`error_count` integer,
	`error_count_reason` text,
	`human_reject_count` integer,
	`human_reject_count_reason` text,
	`interruption_count` integer,
	`interruption_count_reason` text,
	`rework_count` integer,
	`rework_count_reason` text,
	`health_group` text,
	`health_reason` text,
	`computed_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "session_metrics_health_group_check" CHECK("session_metrics"."health_group" IN ('smooth', 'mixed', 'rough')),
	CONSTRAINT "session_metrics_cost_reason_check" CHECK("session_metrics"."cost_reason" IN ('no_usage', 'unpriced', 'incomplete', 'pricing_unavailable'))
);
--> statement-breakpoint
CREATE INDEX `session_metrics_cost_idx` ON `session_metrics` (`cost_micro_usd`);--> statement-breakpoint
CREATE INDEX `session_metrics_error_count_idx` ON `session_metrics` (`error_count`);--> statement-breakpoint
CREATE TABLE `session_tags` (
	`session_id` text NOT NULL,
	`tag_id` integer NOT NULL,
	PRIMARY KEY(`session_id`, `tag_id`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`tag_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `session_tags_tag_id_idx` ON `session_tags` (`tag_id`);--> statement-breakpoint
CREATE TABLE `session_task_types` (
	`session_id` text NOT NULL,
	`task_type_id` integer NOT NULL,
	PRIMARY KEY(`session_id`, `task_type_id`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_type_id`) REFERENCES `task_types`(`task_type_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `session_task_types_task_type_id_idx` ON `session_task_types` (`task_type_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`session_id` text PRIMARY KEY NOT NULL,
	`cwd` text,
	`git_branch` text,
	`entrypoint` text,
	`claude_version` text,
	`title` text,
	`started_at` text,
	`ended_at` text,
	`measured_api_duration_ms` integer,
	`measured_lines_added` integer,
	`measured_lines_removed` integer,
	`source_path` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sessions_started_at_idx` ON `sessions` (`started_at`);--> statement-breakpoint
CREATE INDEX `sessions_ended_at_idx` ON `sessions` (`ended_at`);--> statement-breakpoint
CREATE INDEX `sessions_source_path_idx` ON `sessions` (`source_path`);--> statement-breakpoint
CREATE TABLE `source_files` (
	`path` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`session_id` text,
	`size_bytes` integer NOT NULL,
	`mtime_ms` integer NOT NULL,
	`bytes_read` integer NOT NULL,
	`claude_version` text,
	`status` text NOT NULL,
	`error_count` integer NOT NULL,
	`last_error` text,
	`last_imported_at` text NOT NULL,
	CONSTRAINT "source_files_kind_check" CHECK("source_files"."kind" IN ('session', 'subagent', 'meta')),
	CONSTRAINT "source_files_status_check" CHECK("source_files"."status" IN ('ok', 'partial', 'error'))
);
--> statement-breakpoint
CREATE INDEX `source_files_session_id_idx` ON `source_files` (`session_id`);--> statement-breakpoint
CREATE TABLE `subagent_runs` (
	`agent_id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`agent_type` text,
	`tool_use_id` text,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `subagent_runs_session_id_idx` ON `subagent_runs` (`session_id`);--> statement-breakpoint
CREATE TABLE `tags` (
	`tag_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kept` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "tags_kept_check" CHECK("tags"."kept" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_unique` ON `tags` ("name" COLLATE NOCASE);--> statement-breakpoint
CREATE TABLE `task_types` (
	`task_type_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kept` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "task_types_kept_check" CHECK("task_types"."kept" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_types_name_unique` ON `task_types` ("name" COLLATE NOCASE);--> statement-breakpoint
CREATE TABLE `tasks` (
	`task_id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kept` integer DEFAULT 0 NOT NULL,
	CONSTRAINT "tasks_kept_check" CHECK("tasks"."kept" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_name_unique` ON `tasks` ("name" COLLATE NOCASE);--> statement-breakpoint
CREATE TABLE `tool_events` (
	`tool_use_id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`session_id` text NOT NULL,
	`agent_id` text,
	`tool_name` text NOT NULL,
	`occurred_at` text,
	`is_error` integer,
	`interrupted` integer,
	`permission_decision` text,
	`permission_source` text,
	`human_rejected` integer,
	`file_path_hash` text,
	`skill_name` text,
	FOREIGN KEY (`message_id`) REFERENCES `api_messages`(`message_id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "tool_events_is_error_bool" CHECK("tool_events"."is_error" IN (0, 1)),
	CONSTRAINT "tool_events_interrupted_bool" CHECK("tool_events"."interrupted" IN (0, 1)),
	CONSTRAINT "tool_events_human_rejected_bool" CHECK("tool_events"."human_rejected" IN (0, 1)),
	CONSTRAINT "tool_events_permission_decision_check" CHECK("tool_events"."permission_decision" IN ('accept', 'reject'))
);
--> statement-breakpoint
CREATE INDEX `tool_events_session_id_idx` ON `tool_events` (`session_id`);--> statement-breakpoint
CREATE INDEX `tool_events_message_id_idx` ON `tool_events` (`message_id`);--> statement-breakpoint
CREATE INDEX `tool_events_tool_name_idx` ON `tool_events` (`tool_name`);--> statement-breakpoint
CREATE INDEX `tool_events_file_path_hash_idx` ON `tool_events` (`file_path_hash`);--> statement-breakpoint
CREATE TABLE `turns` (
	`turn_id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`prompted_at` text NOT NULL,
	`prompt_length_chars` integer,
	`git_branch` text,
	`duration_ms` integer,
	`message_count` integer,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `turns_session_id_idx` ON `turns` (`session_id`);--> statement-breakpoint
CREATE INDEX `turns_prompted_at_idx` ON `turns` (`prompted_at`);--> statement-breakpoint
CREATE TABLE `usage_rollup` (
	`hour_start` text NOT NULL,
	`session_id` text NOT NULL,
	`model_key` text NOT NULL,
	`request_count` integer NOT NULL,
	`input_tokens` integer,
	`output_tokens` integer,
	`cache_creation_tokens` integer,
	`cache_read_tokens` integer,
	`cost_micro_usd` integer,
	`unpriced_count` integer DEFAULT 0 NOT NULL,
	`incomplete_count` integer DEFAULT 0 NOT NULL,
	`computed_at` text NOT NULL,
	PRIMARY KEY(`hour_start`, `session_id`, `model_key`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`session_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `usage_rollup_hour_start_idx` ON `usage_rollup` (`hour_start`);--> statement-breakpoint
CREATE INDEX `usage_rollup_session_id_idx` ON `usage_rollup` (`session_id`);