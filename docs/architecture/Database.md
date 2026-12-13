# Database Guide

How the local database works and how to change it. For the wider system see [Architecture.md](Architecture.md).

## Overview

- **Engine:** SQLite, accessed with `better-sqlite3` (synchronous, native).
- **File:** `<userData>/cognivo.db` (macOS: `~/Library/Application Support/Cognivo/cognivo.db`). The path is built in the main process by `getDefaultDbPath`; the renderer can never supply one.
- **Schema source of truth:** `src/main/store/schema.ts` (Drizzle). SQL migrations are *generated* from it.
- **Contents:** metrics copied from Claude Code history. No prompt or reply text is stored. Tool-event file paths are stored only as hashes (`tool_events.file_path_hash`, unsalted by decision), while `sessions.cwd`, `sessions.source_path` and `source_files.path` / `last_error` hold real paths. These stay local and are shown only in the app.

Related files:

| File                                   | Role                                              |
| -------------------------------------- | ------------------------------------------------- |
| `src/main/store/schema.ts`             | Table definitions                                 |
| `src/main/store/connection.ts`                 | Opening connections (`openStore`, `openReadOnly`, `openDrizzle`) |
| `src/main/store/migrate.ts`            | Migration runner and newer-version guard (`NewerSchemaError`) |
| `src/main/store/transaction.ts`        | `inTransaction`, `transactional` (the only way domains open transactions) |
| `src/main/store/repositories/*.ts`     | All SQL for `src/main`, one file per table group (see "Repositories and transactions") |
| `src/main/store/repositories/stored-data-summary.ts`            | Stored-data summary (counts, size, oldest/newest activity) |
| `src/main/store/reset.ts`              | `deleteDatabaseFiles`, `resetDatabase` (delete database) |
| `src/main/app/boot.ts`                     | Opens the store or returns a recovery code        |
| `src/main/domains/retention/apply.ts`          | Deletes expired sessions and their file rows      |
| `src/main/store/migrations/*.sql`      | Generated SQL (plus `meta/` snapshot from drizzle-kit) |
| `drizzle.config.ts`, `scripts/db-generate.mjs` | Migration generation                      |
| `src/main/domains/importer/import.ts`          | Writes the imported tables                        |
| `src/main/domains/analysis/`           | Writes the derived tables (through `store/repositories/`) |
| `src/main/domains/dashboard/dashboard.ts`      | Reads for the UI                                  |

## Tables

There are 16 tables in three kinds, kept strictly apart:

| Kind | Meaning | Who writes it | If you delete it |
| --- | --- | --- | --- |
| **Imported** | Copies of Claude Code history (metrics only) | Import worker | Re-imported on the next sync |
| **Derived** | Totals and costs calculated from imported data | Analysis engine | Rebuilt by clearing it and running an import |
| **User** | What the user typed: labels, ratings, notes | Main process (user edits), plus default labels from the worker | Lost for good |

```mermaid
flowchart LR
    H[(Claude Code<br/>history files)] -->|import worker| I[Imported<br/>source_files, sessions, api_messages,<br/>tool_events, turns, subagent_runs, compactions]
    I -->|analysis engine| D[Derived<br/>session_metrics, usage_rollup]
    P[Prices<br/>pricing.json + settings.json] -->|used to price| D
    U[User<br/>projects, tasks, tags, task_types,<br/>session_labels, session_tags, session_task_types]
    D --> UI[Overview and Sessions screens]
    I --> UI
    U --> UI
```

### How the tables relate

Everything hangs off `sessions`. Read a line as "one session has many messages".

```mermaid
erDiagram
    sessions ||--o{ api_messages : "has"
    sessions ||--o{ turns : "has"
    sessions ||--o{ tool_events : "has"
    sessions ||--o{ subagent_runs : "has"
    sessions ||--o{ compactions : "has"
    api_messages ||--o{ tool_events : "made by"
    turns |o--o{ compactions : "happened in"
    sessions ||--o| session_metrics : "summarised by"
    sessions ||--o{ usage_rollup : "summed into"
    sessions ||--o| session_labels : "labelled by"
    projects ||--o{ session_labels : "RESTRICT"
    tasks |o--o{ session_labels : "SET NULL"
    sessions ||--o{ session_tags : "has"
    tags ||--o{ session_tags : "used by"
    sessions ||--o{ session_task_types : "has"
    task_types ||--o{ session_task_types : "used by"
    source_files }o..o| sessions : "session_id, no foreign key"
```

- Foreign keys to `sessions` are `ON DELETE CASCADE`: deleting a **session** removes its messages, tool events, turns, subagent runs, compactions, metrics, rollup rows and the user's labels for it.
- `session_labels.project_id` is `RESTRICT` (a project in use cannot be deleted). `session_labels.task_id` is `SET NULL`.
- There is deliberately **no** foreign key between `sessions` and `source_files` (dotted line above). A session can come from several files, and removing a file row must never delete a session. Retention joins them through `source_files.session_id`, a plain indexed column.
- `subagent_runs.tool_use_id` and `sessions.source_path` are also plain text with no foreign key, because the row they point at may be missing.

Each table below lists every column: what it stores and why it is there. `PK` = primary key, `FK` = foreign key. Unless a column says otherwise, **NULL means "not available"**, never 0.

### Imported tables (copies of history; a re-import may replace them)

#### `source_files`: one row per history file read

Lets the importer skip files that have not changed and resume files that have grown.

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `path` (PK) | Full path of the history file | Identifies the file. Real path text, kept locally by decision |
| `kind` | `session`, `subagent` or `meta` | Tells the importer how to parse the file |
| `session_id` | Session the file belongs to (main file: its name; subagent file: its parent folder). NULL when unknown | Retention uses it to delete a session's file rows with the session. Indexed, not a foreign key |
| `size_bytes`, `mtime_ms` | File size and modified time at the last read | Compared on the next sync: unchanged means skip |
| `bytes_read` | How far the importer got | The resume checkpoint. A grown file continues from here |
| `claude_version` | Claude Code version that wrote the file | Flags versions the parser has not been tested on |
| `status` | `ok`, `partial` or `error` | `partial` = an unknown record type or parser crash (format drift). Shown in diagnostics |
| `error_count` | Problems counted while reading | Shows how clean the file was |
| `last_error` | Redacted reason the last read failed | Diagnostics. Keeps the real path text, by decision |
| `last_imported_at` | When the file was last read | Stored for diagnostics; not read by the app yet |

#### `sessions`: one row per Claude Code session

The anchor table. Every other table points at it.

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `session_id` (PK) | Claude's session id | Natural key, so re-import is idempotent |
| `cwd` | Working folder of the session | Source of the default project label and the folder name in lists |
| `git_branch` | Branch at the time | Context in the Sessions list and filters |
| `entrypoint` | How Claude Code was started | Context shown in session detail |
| `claude_version` | Claude Code version | Context and format debugging |
| `title` | Title Claude gave the session | Display name. The user's `session_labels.title_override` wins over it |
| `started_at`, `ended_at` | First and last activity (UTC ISO text) | Sorting, and retention uses `COALESCE(ended_at, started_at)`. Both indexed |
| `measured_api_duration_ms` | API time reported by Claude Code (`cost-state`) | A measured duration to show next to the estimate. Never used for cost |
| `measured_lines_added`, `measured_lines_removed` | Lines changed, reported by Claude Code | Shown as measured output. Never used for cost |
| `source_path` | First file the session was seen in | Lets the transcript view find Claude's own file. No foreign key |

`measured_*` values merge with MAX on duplicates.

#### `api_messages`: one row per API response (de-duplicated by message id)

The base for all cost and token numbers.

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `message_id` (PK) | Anthropic message id | De-duplicates streamed copies of one response |
| `session_id` (FK) | Owning session | Cascade delete, grouping |
| `agent_id` | NULL for the main thread, else the subagent | Splits main and subagent cost (`session_metrics.cost_subagent_micro_usd`) |
| `model` | Model id exactly as reported | Price lookup and per-model charts. NULL if absent, never guessed |
| `occurred_at` | When the response happened | Hourly rollup and date filters |
| `input_tokens`, `output_tokens` | Fresh input and output tokens | Core of every cost number |
| `cache_creation_5m_tokens`, `cache_creation_1h_tokens` | Cache writes by lifetime | The two lifetimes have different prices |
| `cache_creation_tokens` | Total cache writes | Totals when the split is not given |
| `cache_read_tokens` | Cache reads | Cheap tokens, priced separately |
| `thinking_tokens` | Extended-thinking tokens | Shown in detail |
| `web_search_requests`, `web_fetch_requests` | Count of web tool requests | Usage detail |
| `stop_reason` | Why the response ended, as reported | Stored for later; not read by the app yet |
| `effort` | Effort setting of the request | Shown in session detail and the Calls page |
| `skill` | Skill Claude Code attributed this response to | Skill attribution on the detail page |
| `mcp_server` | MCP server attributed to the response, if any | Stored for later; the app derives server names from tool names today |
| `request_id`, `speed`, `service_tier`, `inference_geo`, `claude_version` | Request details that can change the price | Pricing inputs |
| `priced_model` | Price-list model actually used | Shows which price matched |
| `cost_status` | See below. NULL = not priced yet | Drives "price me" and the "unpriced" notices. Indexed |
| `derived_cost_micro_usd` | Estimated cost in millionths of a dollar | The estimate itself. NULL when unknown, never 0 |

`cost_status` values:
- `priced`: exact or prefix match in the price list.
- `fallback`: matched by model family (an approximation).
- `unpriced`: no price for the model.
- `incomplete`: a token count was missing.

**Merge rule (MAX).** On a duplicate `message_id`, the token and count columns keep the larger value, and NULL never overwrites a number. Streaming duplicates carry partial counts. Raising any of them sets `cost_status` to NULL so the row is priced again. Other columns keep `COALESCE(existing, new)`.

#### `tool_events`: one row per tool call (no content)

Used to count errors, rejections and interruptions.

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `tool_use_id` (PK) | Id of the call | Natural key |
| `message_id` (FK), `session_id` (FK) | The response that made the call, and its session | A call's cost is the cost of its response (never split across calls) |
| `agent_id` | NULL for main thread, else subagent | Attributes the call to a subagent run |
| `tool_name` | For example `Bash`, `Edit`, `mcp__x__y` | Calls page and per-tool counts |
| `occurred_at` | When it ran | Ordering and turn assignment |
| `is_error` | 0/1 | Errored-call count. NULL = outcome never recorded |
| `interrupted` | 0/1 | Interruption signal |
| `permission_decision` | `accept` or `reject` | Whether the user allowed the call |
| `permission_source` | Where the decision came from | Stored for later; not read by the app yet |
| `human_rejected` | 0/1 | The user said no |
| `file_path_hash` | Hash of the file path touched | Spots repeated work on one file without storing the path |
| `skill_name` | Skill name, Skill tool only (never arguments) | Skill usage |

#### `turns`: one row per typed user prompt (metadata only)

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `turn_id` (PK) | Id of the prompt record | Joins to the transcript, which reads text from Claude's file on demand |
| `session_id` (FK) | Owning session | Cascade delete |
| `prompted_at` | When the prompt was sent | Orders turns and assigns responses and calls to a turn |
| `prompt_length_chars` | Length of the prompt, not its text | Stored for prompt-size insight without keeping content; not read by the app yet |
| `git_branch` | Branch at the time | Context |
| `duration_ms` | How long the turn took | Turn duration |
| `message_count` | Messages in the turn, as Claude Code reports | Turn size |

A row exists only for a typed prompt (human origin, string content, not meta; `isTypedPrompt`). No text is stored.

#### `subagent_runs`: one row per subagent run

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `agent_id` (PK) | Id of the run | Matches `agent_id` on messages and calls |
| `session_id` (FK) | Parent session | Cascade delete |
| `agent_type` | Kind of subagent | Display and grouping |
| `tool_use_id` | The Agent call that started it (no FK) | Links a run to the turn and skill of the call that spawned it. The run's description is never stored |

#### `compactions`: one row per compaction

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `compaction_id` (PK) | Record uuid | Natural key |
| `session_id` (FK) | Owning session | Cascade delete |
| `agent_id` | Main thread or subagent | Attribution |
| `turn_id` (FK, SET NULL) | Turn it happened in | Shows compactions on the turn list. Becomes NULL if the turn goes |
| `occurred_at` | When | Ordering |
| `trigger` | Why it ran, as reported | Explains the compaction. The summary text is never stored |
| `pre_tokens`, `post_tokens` | Context size before and after | Shows how much was saved |

### Derived tables (computed by the analysis engine; safe to delete and rebuild)

#### `usage_rollup`: one row per (UTC hour, session, model)

This is what the Overview charts read, so the dashboard never has to scan `api_messages`. Composite PK `(hour_start, session_id, model_key)`.

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `hour_start` | UTC hour, ISO text | The time bucket. Hourly buckets add up to days and weeks |
| `session_id` (FK) | Session | Cascade delete and per-session views |
| `model_key` | Normalised model id | Groups model versions together |
| `request_count` | Responses in the bucket | Activity chart |
| `input_tokens`, `output_tokens`, `cache_creation_tokens`, `cache_read_tokens` | Token sums. NULL when every message is NULL for that field | Token charts |
| `cost_micro_usd` | Sum of `priced` and `fallback` costs. NULL when none is priced | Cost charts |
| `unpriced_count` | Messages with no price for their model | Drives the "N messages not priced" notice |
| `incomplete_count` | Messages missing a token count | Same, for missing tokens |
| `computed_at` | When it was calculated | Freshness and debugging |

#### `session_metrics`: one row per session

Cached so the Sessions list can sort and page without adding things up each time.

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `session_id` (PK, FK) | Session | One row per session |
| `total_input_tokens`, `total_output_tokens`, `total_cache_read_tokens`, `total_cache_creation_tokens` | Totals. NULL when any message lacks that count | List columns and sorting |
| `cost_micro_usd` | Same rule as `usage_rollup`. Indexed | Cost column and "most expensive" sort |
| `cost_subagent_micro_usd` | Part of the cost from subagent messages | Shows how much came from subagents |
| `cost_reason` | Why cost is NULL: `no_usage`, `unpriced`, `incomplete`, `pricing_unavailable` | The UI says why instead of showing a blank |
| `uncosted_message_count` | Messages left out of the cost | "Cost is partial" notice |
| `turn_count` | Number of turns | List column |
| `error_count`, `error_count_reason` | Errored tool calls, and why NULL | Error column. Indexed |
| `human_reject_count`, `interruption_count`, `rework_count`, `health_group`, plus a `*_reason` for each | **Reserved, not computed yet.** Counts and `health_group` (`smooth`, `mixed`, `rough`) stay NULL, and each reason holds `not_computed_yet` | Planned friction signals for the list |
| `computed_at` | When it was calculated | Freshness |

### User tables (entered by the user; never written by import or recompute)

#### `session_labels`: one row per session

| Column | Stores | Why it is needed |
| --- | --- | --- |
| `session_id` (PK, FK) | Session | One label row per session. Cascade delete |
| `title_override` | Title the user typed | Wins over `sessions.title` |
| `project_id` (FK, RESTRICT, NOT NULL) | Project | Every session has a project. Created from the folder name after import, and a sync never overwrites it |
| `task_id` (FK, SET NULL) | Task | Optional grouping |
| `rating` | 1 to 5. NULL = not rated, never 0 | Quality rating. Indexed |
| `rating_note` | Free text note | Why the user gave that rating |
| `updated_at` | When the user last saved. NULL until they do | Tells a default row from an edited one |

#### Label names and links

| Table | Stores | Notes |
| --- | --- | --- |
| `projects`, `tasks`, `tags`, `task_types` | One row per name: `project_id` / `task_id` / `tag_id` / `task_type_id` (PK) and `name` | Names are unique ignoring case. No seed data |
| `kept` (on each of those four) | 1 only for a name added in Labels settings, else 0 | A name no session uses and with `kept = 0` is removed by `pruneUnusedLabels` (every label update, after import, after retention) |
| `session_tags`, `session_task_types` | Link rows (`session_id`, `tag_id` or `task_type_id`) | Composite PK. Both foreign keys cascade. Many-to-many |

Writes: the import worker creates default labels (`syncLabels`). The main process writes user edits in one transaction (`sessions:update`, `sessions:bulk-update`, `labels:add`, `labels:rename`, `labels:delete`). Code: `src/main/domains/sessions/labels.ts`, `label-names.ts`, `bulk-edit.ts`. Delete database removes every user row; only default projects return, from the next import.

### Cost is derived and rebuildable

`api_messages.derived_cost_micro_usd` and the cost columns in the derived tables are calculated from stored tokens and the current price list. Clearing them and re-pricing restores them. **Prices are not stored in the database.** The default list is `resources/pricing.json`, and custom prices are in `settings.json` (`pricing.overrides`). See [Derived_Cost_Implementation.md](../features/Derived_Cost_Implementation.md).

## Conventions (follow these in every change)

| Rule                              | Detail                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| **NULL means "not available"**    | Never store 0 for an unknown count or cost. A sum over all-NULL inputs is NULL. Where useful, a sibling `*_reason` column says why. |
| **Money is integer micro-dollars** | $1 = 1,000,000. Avoids floating point drift. Convert only at display time.           |
| **Times are ISO-8601 UTC text**   | e.g. `2026-11-08T14:00:00.000Z`. Sorts correctly as text. `usage_rollup.hour_start` is the UTC hour. |
| **Booleans are `INTEGER` 0/1**    | Enforced with a `CHECK (col IN (0, 1))`.                                             |
| **Enums are `TEXT` + `CHECK`**    | e.g. `health_group`, `status`, `kind`.                                                 |
| **Natural primary keys**          | Source ids (`session_id`, `message_id`, `tool_use_id`) are the PK so re-import is naturally idempotent. |
| **Certainty labels**              | The labels are `measured`, `estimated` and `inferred`. Costs are calculated from token usage and labelled `estimated`; token and session counts are `measured`. Carry the label all the way to the UI. |

## Connections

SQLite allows many readers and one writer; WAL mode lets them run concurrently. Cognivo keeps three kinds of connection:

| Connection         | Owner        | Opened with       | Used for                                    |
| ------------------ | ------------ | ----------------- | ------------------------------------------- |
| Main write handle  | Main process | `openStore`       | Startup: runs migrations. Held open until quit. |
| Worker write handle | Import worker | `openStore`      | Import writes and analysis recompute        |
| Read-only handle   | Main process | `openReadOnly`    | `dashboard:get` queries (`query_only = ON`) |

`openStore` first opens the file and reads `user_version` **before any pragma** (setting WAL rewrites the file header, and an older app must never modify a database written by a newer one). A newer version throws `NewerSchemaError`; a file that cannot be read throws `StoreOpenError`. Then it sets `journal_mode = WAL`, `foreign_keys = ON`, `synchronous = NORMAL`, `busy_timeout = 5000`, then applies migrations. At startup `openDatabaseOrRecover()` (`boot.ts`) wraps this and maps the three failures (`cannot_open`, `migration_failed`, `newer_version`) to a recovery screen instead of a crash. If a writer holds the lock, others wait up to 5 s instead of failing immediately.

Rules of thumb:

- **Only the main process and the worker touch the database.** The renderer goes through IPC.
- **Long writes belong in the worker.** `better-sqlite3` is synchronous, so a heavy query on the main thread freezes the app.
- **Dashboard reads use the read-only handle**, never the write handle.

## Migrations

Versioning lives in SQLite's `PRAGMA user_version`. On every `openStore`, `migrate()`:

1. Loads all `migrations/*.sql` (bundled into the build by Vite's `import.meta.glob`).
2. Sorts by the numeric filename prefix; the 1-based position is the version.
3. For each migration newer than `user_version`:
   1. Turns `foreign_keys` **off**, outside the transaction. SQLite ignores this pragma once a transaction is open, so it cannot be done inside one.
   2. Runs the statements **in a transaction** (split on drizzle-kit's `--> statement-breakpoint` marker). The `PRAGMA foreign_keys` lines drizzle-kit wraps around a table rebuild are stripped (`stripForeignKeyPragmas`), because the runner owns that setting.
   3. Runs `PRAGMA foreign_key_check`. Any violation throws, and the transaction rolls back.
   4. Bumps `user_version` and commits.
   5. Restores `foreign_keys` to what it was, on success and on failure.

Foreign keys must be off because drizzle-kit changes constraints and column types by rebuilding the table (create `__new_x`, copy, `DROP TABLE x`, rename). With foreign keys on, the `DROP TABLE sessions` would fire every `ON DELETE CASCADE` and silently delete all messages, tool events, metrics and the user's labels, ratings and notes.

If a migration fails, the transaction rolls back and the app shows the recovery screen (`migration_failed`) rather than run on a half-migrated database. A database whose `user_version` is greater than the newest bundled migration is refused (`newer_version`). Migrations are **forward-only**; there is no down migration.

### Changing the schema

Edit `src/main/store/schema.ts`, then:

```bash
npm run db:generate
```

Pre-release policy (current): there is exactly **one** migration, `0000_init.sql`, and **no `0001`** is added before the first release. `db:generate` deletes the migrations folder and regenerates it from `schema.ts` each time, so there is never a stack of migrations. The baseline keeps `user_version = 1`, so an older local database opens fine and then fails with `no such column` or `no such table`. **Developers must delete old local databases by hand** (`cognivo.db`, `-wal`, `-shm`, or the whole `COGNIVO_USER_DATA_DIR`). The recovery screen does not detect this, and a boot-time schema check was declined. Numbered migrations start at the first release.

After the first official release this must change: stop regenerating, and add new numbered migrations on top (see below).

> Note: `README.md` still refers to `0001_init.sql`; the actual file is `0000_init.sql`. drizzle-kit numbers from 0000, and the runner maps position to `user_version` starting at 1.

### After release: adding a migration

Once real users have databases, never edit an applied migration. Add a new one with the next number (for example `0001_add_x.sql`), written or generated so it upgrades an existing database in place. Keep each migration small, and ensure it works on a database that already has data. A table rebuild is safe: the runner switches foreign keys off for you and refuses to commit if the rebuild leaves orphaned rows. `tests/backend/store/connection.test.ts` covers this with a rebuild of `sessions` on a populated database. Update `schema.ts` to match, and the drift test in `tests/backend/store/connection.test.ts` will tell you if the two disagree.

## How data gets in (the importer)

`importHistory()` in `src/main/domains/importer/import.ts` runs in the worker:

1. **Discover** history files under each configured source (a list of resolved folders passed to the worker, default `<CLAUDE_CONFIG_DIR or ~/.claude>/projects`), de-duplicated by absolute path. A missing source is skipped with a log code.
2. **Skip or resume.** If retention is on, a file whose mtime is before the cutoff is skipped and gets no row (counted as `filesExcluded`). Otherwise compare size and mtime with its `source_files` row: unchanged files are skipped; grown files resume from `bytes_read`. Files Claude has since removed are never read again and never marked as errors.
3. **Parse** lines with `importer/parser/` (the only code that knows the file format) into typed records. There is no version gate: any Claude Code version is parsed, and files with a version other than the tested 2.1.x are counted (logged per run as `import.untested_version`, a file count only). Unknown record types and bad lines are counted, not fatal (logged per run as `import.lines_skipped` with counts per reason); an unknown record type or parser crash marks the file `partial`. A failed file is logged as `import.file_failed` with an error code and a redacted `err_message`.
4. **Write in batches** (500 lines per transaction by default). Each batch commits together with its `bytes_read` checkpoint, so a crash or cancel loses at most one batch and never leaves a half-applied one.
5. **Upsert, never blind insert.** `INSERT ... ON CONFLICT DO UPDATE` means a value already stored is kept and a later duplicate can fill a NULL. Token and count columns merge with MAX instead (see above). Re-importing the same data changes nothing.
6. **Recompute derived tables** for the sessions touched in this run (`recomputeStale`): messages with `cost_status` NULL are priced first (`priceSessionMessages`), then `recomputeSessionMetrics` and `recomputeUsageRollup` run. Default labels follow (`syncLabels`). Cost is derived from tokens, not read from `cost-state`.
7. **Retention** (`src/main/domains/retention/`) after every run: sessions whose `COALESCE(ended_at, started_at)` is before the cutoff (`now - retention.days`) are deleted, with their `source_files` rows (by `session_id`), in chunks of 500 per transaction. Sessions with no timestamps are never deleted. A parsed session that is already older than the cutoff is deleted again in the same run. The cutoff is derived, never stored.

Prepared statements are created once per run and reused.

## How data gets out

- **Dashboard:** `getDashboardData(db, range, ...)` runs aggregation queries on the read-only handle and returns plain objects. Most read `usage_rollup`.
- **Query safety:** always use bound parameters (`?` / `@name`). Never build SQL by concatenating strings, especially from anything that came over IPC.
- **Validate at the edge:** the range value is checked against a fixed list (`parseDashboardRequest`) before any query runs.

## Repositories and transactions

All SQL in `src/main/` lives in `src/main/store/repositories/`. Domains hold logic only. Lint enforces this in `src/main` and `src/analysis-engine`; no file is exempt.

- **One file per table group.** `sessions`, `session-list`, `session-labels`, `labels`, `rollups`, `activity`, `source-files`, `api-messages`, `import-writer`, `stored-data-summary`.
- **Intent-named functions.** For example `sessionExists`, not `selectOne`. The connection is the first parameter (`db`).
- **Pass kinds, not identifiers.** `labels.ts` takes a constrained `NameTable` value and maps it to table names inside `store/`. Never pass a table or column name in from a domain.
- **Prepare once on hot paths.** `createImportWriter(db)` prepares the importer's statements once per run and returns functions that reuse them.
- **Transactions.** Use `inTransaction(db, fn)` or `transactional(db, fn)` from `store/transaction.ts`. Nested calls are savepoints, and a throw rolls back. The domain owns the boundary: it decides which writes commit together.

## Working with the database in code

Two styles are used; pick the one that fits.

**Plain `better-sqlite3`** for hot paths and bulk work (importer, rollups, dashboard):

```ts
const row = db
  .prepare('SELECT MIN(hour_start) AS first FROM usage_rollup')
  .get() as { first: string | null }

const insert = db.prepare('INSERT INTO turns (turn_id, session_id, prompted_at) VALUES (?, ?, ?)')
const insertMany = db.transaction((rows) => { for (const r of rows) insert.run(...r) })
```

**Drizzle query builder** for typed, simple queries:

```ts
import { openDrizzle } from './store/connection'
import { sessions } from './store/schema'

const d = openDrizzle(db)
const recent = d.select().from(sessions).limit(10).all()
```

Guidelines:

- Wrap multi-statement writes in `db.transaction(...)`; it is much faster and atomic.
- Treat results as `number | null` for any nullable column. Do not coerce NULL to 0.
- Keep SQL in `main/store/`; never import `better-sqlite3` in `shared/`, `analysis-engine/` or the renderer.
- Analysis-engine functions are pure: they take plain records and return plain results. The jobs in `main/domains/analysis/` take an open handle and a `now` argument, load through repositories and write the results back. They do not read the clock.

## Settings are not in the database

Settings live in `<userData>/settings.json` (`src/main/domains/settings/settings-store.ts`), written atomically (temp file + rename), so they survive Delete database and are readable when the database is broken:

```ts
interface Settings {
  schemaVersion: 1
  consent: { status: 'not_granted' | 'granted' | 'revoked'; grantedAt: string | null; policyVersion: number }
  sources: Array<{ id: string; path: string; lastSyncedAt: string | null }>
  sourcesChangedSinceSync: boolean
  retention: { days: number | null } // null = Forever
  lastSyncedAt?: string
  pricing: { overrides: Record<string, Partial<TokenRates>>; appliedHash: string | null; lastRecalculatedAt: string | null }
}
```

`outdated` is derived (granted under an older `CONSENT_POLICY_VERSION`); bump the version to ask users again. A file in the old shape (`consent.granted` boolean) is unreadable and resets to defaults. Numbered settings versions start at release.

## Inspecting the database

Close the app first, or use a read-only open, to avoid lock contention.

```bash
sqlite3 -readonly "$HOME/Library/Application Support/Cognivo/cognivo.db"
```

Useful queries:

```sql
PRAGMA user_version;                       -- migration version
.tables
SELECT status, COUNT(*) FROM source_files GROUP BY status;
SELECT model_key, SUM(cost_micro_usd) / 1e6 AS usd
  FROM usage_rollup GROUP BY model_key ORDER BY usd DESC;
SELECT cost_status, COUNT(*) FROM api_messages GROUP BY cost_status;
```

Deleting the database from the app (Data and privacy, typed `DELETE`) runs `resetDatabase()`: stop the sync, close both handles, remove those three files, relaunch. It keeps `settings.json` and logs. To start clean in development, delete `cognivo.db`, `cognivo.db-wal` and `cognivo.db-shm` (all three), or point `COGNIVO_USER_DATA_DIR` at a fresh folder. Derived tables alone can be rebuilt by clearing them and running an import.

## Testing

| Test                                | Covers                                                           |
| ----------------------------------- | ---------------------------------------------------------------- |
| `tests/backend/store/connection.test.ts`    | WAL and foreign keys on, migrations idempotent, rollback on failure, schema/migration drift |
| `tests/backend/store/transaction.test.ts`, `tests/backend/store/repositories/{sessions,source-files,labels,import-writer}.test.ts` | Savepoints and rollback, repository queries, name tables, prepared import statements |
| `tests/backend/domains/importer/importer.test.ts` | Idempotent re-import, resume from checkpoint, NULL handling      |
| `tests/backend/analysis-engine/`, `tests/backend/domains/analysis/`, `tests/backend/domains/pricing/` | Pure calculations, derived tables, pricing, re-pricing |
| `tests/backend/domains/dashboard/dashboard.test.ts` | Aggregation queries and range handling                           |
| `tests/backend/app/boot.test.ts`, `tests/backend/store/reset.test.ts` | Recovery codes, newer-version guard, delete sequence |
| `tests/backend/domains/retention/`, `tests/backend/store/repositories/stored-data-summary.test.ts`, `tests/backend/domains/settings/` | Retention, stored-data summary, settings shape |
| `tests/backend/domains/sessions/labels.test.ts`, `detail.test.ts`, `tests/backend/integration/labels-survive-sync.test.ts` | User labels: defaults, all-or-nothing update, pruning, a sync never changes them |

Pattern: create a temp directory, `openStore(join(dir, 'x.db'))`, run the code, assert, delete the directory in `afterEach`. Use `tests/helpers/synthetic-history.ts` and `tests/fixtures/` for input. Never use a real user's history in tests.

## Checklist for a schema change

1. Edit `schema.ts` (follow the conventions above: NULL semantics, micro-dollars, CHECK constraints, indexes for new query paths).
2. Run `npm run db:generate` (pre-release) or add a numbered migration (post-release).
3. Update the importer or analysis engine that writes the new data.
4. Update dashboard queries and `src/shared/contract/` types if the UI needs it.
5. Add or update tests, including the NULL case.
6. Delete your local dev database and run `npm run dev` to confirm a clean start.
7. Run `npm test` and `npm run typecheck`.
