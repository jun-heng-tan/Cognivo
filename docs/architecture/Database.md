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
| `src/main/store/db.ts`                 | Opening connections (`openStore`, `openReadOnly`, `openDrizzle`) |
| `src/main/store/migrate.ts`            | Migration runner and newer-version guard (`NewerSchemaError`) |
| `src/main/store/summary.ts`            | Stored-data summary (counts, size, oldest/newest activity) |
| `src/main/store/reset.ts`              | `deleteDatabaseFiles`, `resetDatabase` (delete database) |
| `src/main/boot.ts`                     | Opens the store or returns a recovery code        |
| `src/main/retention/index.ts`          | Deletes expired sessions and their file rows      |
| `src/main/store/migrations/*.sql`      | Generated SQL (plus `meta/` snapshot from drizzle-kit) |
| `drizzle.config.ts`, `scripts/db-generate.mjs` | Migration generation                      |
| `src/main/importer/import.ts`          | Writes the imported tables                        |
| `src/analysis-engine/`                 | Writes the derived tables                         |
| `src/main/dashboard/dashboard.ts`      | Reads for the UI                                  |

## Tables

Three kinds, kept strictly apart: imported, derived and user.

```mermaid
erDiagram
    sessions ||--o{ api_messages : "session_id"
    sessions ||--o{ turns : "session_id"
    sessions ||--o{ tool_events : "session_id"
    sessions ||--o{ subagent_runs : "session_id"
    sessions ||--o{ compactions : "session_id"
    turns |o--o{ compactions : "turn_id"
    api_messages ||--o{ tool_events : "message_id"
    sessions ||--o| session_metrics : "session_id"
    sessions ||--o{ usage_rollup : "session_id"
    sessions ||--o| session_labels : "session_id"
    sessions ||--o{ session_tags : "session_id"
    sessions ||--o{ session_task_types : "session_id"
    projects ||--o{ session_labels : "RESTRICT"
    tasks |o--o{ session_labels : "SET NULL"
    tags ||--o{ session_tags : "tag_id"
    task_types ||--o{ session_task_types : "task_type_id"
```

Foreign keys to `sessions` are `ON DELETE CASCADE`, so deleting a **session** removes its messages, tool events, turns, subagent runs, compactions, metrics, rollup rows and the user's labels for it. `session_labels.project_id` is `RESTRICT` (a project in use cannot be deleted) and `session_labels.task_id` is `SET NULL`. There is deliberately **no** foreign key between `sessions.source_path` and `source_files` (a session can come from several files, and removing a file row must never delete a session). Retention links the two through `source_files.session_id`, which is a plain indexed column, not a foreign key.

### Imported (copies of history; a re-import may replace them)

| Table          | One row per                    | Notable columns                                                                 |
| -------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| `source_files` | History file read              | `path` (PK), `session_id` (nullable, indexed; set by the importer, used by retention), `kind` (session/subagent/meta), `size_bytes`, `mtime_ms`, `bytes_read` (the resume checkpoint), `status` (ok/partial/error; `partial` = the file had an unknown record type or a parser crash, i.e. format drift, never just a different Claude Code version), `last_error` (keeps the real path text, by decision) |
| `sessions`     | Claude Code session            | `session_id` (PK), `cwd`, `git_branch`, `started_at`, `ended_at` (last activity; indexed by `sessions_ended_at_idx`), `source_path` (first file seen, no FK), `measured_api_duration_ms`, `measured_lines_added`, `measured_lines_removed` (from `cost-state`; duration and lines only, never cost) |
| `api_messages` | Deduplicated API response      | `message_id` (PK), `model`, `occurred_at`, token columns (input, output, cache creation 5m/1h, cache read, thinking), `web_search_requests`, `web_fetch_requests`, `skill`, `mcp_server`. Pricing inputs: `request_id`, `speed`, `service_tier`, `inference_geo`, `claude_version`. Derived cost: `priced_model`, `cost_status` (`priced`, `fallback`, `unpriced`, `incomplete`; NULL = not priced yet), `derived_cost_micro_usd` (NULL when unknown, never 0). Indexed by `api_messages_cost_status_idx`. |
| `tool_events`  | Tool call                      | `tool_use_id` (PK), `tool_name`, `is_error`, `interrupted`, `permission_decision`, `human_rejected`, `file_path_hash`, `skill_name` (Skill tool only, name only) |
| `turns`        | User prompt (metadata only)    | `turn_id` (PK), `prompted_at`, `prompt_length_chars`, `duration_ms`, `git_branch`             |
| `subagent_runs` | Subagent run                  | `agent_id` (PK), `session_id`, `agent_type`, `tool_use_id` (the Agent call that started it; no FK). The description is never stored |
| `compactions`  | Compaction                     | `compaction_id` (PK, record uuid), `session_id`, `agent_id`, `turn_id` (SET NULL), `occurred_at`, `trigger`, `pre_tokens`, `post_tokens` |

A `turns` row exists for a record the importer classifies as a typed prompt (human origin, string content, not meta; `isTypedPrompt`). The Turns tab reads message text from Claude Code's own file on demand and joins it to these rows by `turn_id`; no text is stored.

### Derived (computed by the analysis engine; safe to delete and rebuild)

| Table             | One row per                    | Notable columns                                                                 |
| ----------------- | ------------------------------ | ------------------------------------------------------------------------------- |
| `session_metrics` | Session                        | token totals by type (input, output, cache read, cache creation; NULL when any message lacks that count), `cost_micro_usd` (same rule as `usage_rollup`, NULL with `cost_reason` when nothing is priced), `cost_subagent_micro_usd`, `uncosted_message_count`, `turn_count`, `error_count` (errored tool calls), reject/interruption/rework counts each with a `*_reason`, `health_group` (smooth/mixed/rough). Cached for the Sessions list; recomputed after import and repricing. |
| `usage_rollup`    | (UTC hour, session, model)     | token sums, plus `cost_micro_usd` (sum of `priced` and `fallback` message costs; NULL when none is priced), `unpriced_count` (`unpriced` or `incomplete` messages) and `fallback_count`. Composite PK. This is what the dashboard charts read. |

### User (entered by the user; never written by import or recompute)

| Table | One row per | Notable columns |
| ----- | ----------- | --------------- |
| `session_labels` | Session | `session_id` (PK), `title_override` (wins over `sessions.title`), `project_id` (NOT NULL), `task_id`, `rating` (1–5, NULL = not rated, never 0), `rating_note`, `updated_at` (NULL until the user first saves). Created with the folder's project by `ensureDefaultLabels` after every import (plan D12); a sync never updates an existing row. |
| `projects`, `tasks`, `tags`, `task_types` | Label name | id (PK), `name` (unique ignoring case: `UNIQUE INDEX … (name COLLATE NOCASE)`). No seed data. `kept` (0/1, default 0) is 1 only for a name added in Labels. A name no session uses and with `kept = 0` is removed by `pruneUnusedLabels`, which runs in every label update, after import and after retention. |
| `session_tags`, `session_task_types` | Session and name | composite PK; both foreign keys cascade. |

Writes: the import worker creates default labels (`syncLabels`); the main process writes user edits on its write connection in one transaction (`sessions:update`, `sessions:bulk-update`, `labels:add`, `labels:rename`, `labels:delete`, plan D13). Code: `src/main/sessions/labels.ts`, `src/main/sessions/label-names.ts`, `src/main/sessions/bulk-edit.ts`. Delete database removes every user row, and nothing is re-created except default projects from the next import.

**Cost is derived and rebuildable.** `api_messages.derived_cost_micro_usd` and the `usage_rollup` cost columns are calculated from stored tokens and the current price list; clearing them and re-pricing restores them. The table `session_model_costs` and the columns `sessions.measured_cost_micro_usd` and `sessions.has_unknown_model_cost` no longer exist. **Prices are not stored in the database.** The default list is `resources/pricing.json`; custom prices are in `settings.json` (`pricing.overrides`). See [Derived_Cost_Implementation.md](../features/Derived_Cost_Implementation.md).

**Merge rule (MAX).** On a duplicate `message_id` the token and count columns (`input_tokens`, `output_tokens`, `cache_creation_tokens`, `cache_read_tokens`, `cache_creation_5m_tokens`, `cache_creation_1h_tokens`, `thinking_tokens`, `web_search_requests`, `web_fetch_requests`) keep the larger value, NULL never overwriting a number. Raising any of them sets `cost_status` to NULL so the row is priced again. Other columns keep `COALESCE(existing, excluded)`. `cost-state` duration and lines on `sessions` also merge with MAX.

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
3. For each migration newer than `user_version`, runs it **in a transaction** (statements split on drizzle-kit's `--> statement-breakpoint` marker) and bumps `user_version`.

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

Once real users have databases, never edit an applied migration. Add a new one with the next number (for example `0001_add_x.sql`), written or generated so it upgrades an existing database in place. Keep each migration small, and ensure it works on a database that already has data. Update `schema.ts` to match, and the drift test in `tests/unit/store.test.ts` will tell you if the two disagree.

## How data gets in (the importer)

`importHistory()` in `src/main/importer/import.ts` runs in the worker:

1. **Discover** history files under each configured source (a list of resolved folders passed to the worker, default `<CLAUDE_CONFIG_DIR or ~/.claude>/projects`), de-duplicated by absolute path. A missing source is skipped with a log code.
2. **Skip or resume.** If retention is on, a file whose mtime is before the cutoff is skipped and gets no row (counted as `filesExcluded`). Otherwise compare size and mtime with its `source_files` row: unchanged files are skipped; grown files resume from `bytes_read`. Files Claude has since removed are never read again and never marked as errors.
3. **Parse** lines with `importer/parser/` (the only code that knows the file format) into typed records. There is no version gate: any Claude Code version is parsed, and files with a version other than the tested 2.1.x are counted (logged per run as `import.untested_version`, a file count only). Unknown record types and bad lines are counted, not fatal (logged per run as `import.lines_skipped` with counts per reason); an unknown record type or parser crash marks the file `partial`. A failed file is logged as `import.file_failed` with an error code and a redacted `err_message`.
4. **Write in batches** (500 lines per transaction by default). Each batch commits together with its `bytes_read` checkpoint, so a crash or cancel loses at most one batch and never leaves a half-applied one.
5. **Upsert, never blind insert.** `INSERT ... ON CONFLICT DO UPDATE` means a value already stored is kept and a later duplicate can fill a NULL. Token and count columns merge with MAX instead (see above). Re-importing the same data changes nothing.
6. **Recompute derived tables** for the sessions touched in this run (`recomputeStale`): messages with `cost_status` NULL are priced first (`priceSessionMessages`), then `recomputeSessionMetrics` and `recomputeUsageRollup` run. Cost is derived from tokens, not read from `cost-state`.
7. **Retention** (`src/main/retention/`) after every run: sessions whose `COALESCE(ended_at, started_at)` is before the cutoff (`now - retention.days`) are deleted, with their `source_files` rows (by `session_id`), in chunks of 500 per transaction. Sessions with no timestamps are never deleted. A parsed session that is already older than the cutoff is deleted again in the same run. The cutoff is derived, never stored.

Prepared statements are created once per run and reused.

## How data gets out

- **Dashboard:** `getDashboardData(db, range, ...)` runs aggregation queries on the read-only handle and returns plain objects. Most read `usage_rollup`.
- **Query safety:** always use bound parameters (`?` / `@name`). Never build SQL by concatenating strings, especially from anything that came over IPC.
- **Validate at the edge:** the range value is checked against a fixed list (`parseDashboardRequest`) before any query runs.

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
import { openDrizzle } from './store/db'
import { sessions } from './store/schema'

const d = openDrizzle(db)
const recent = d.select().from(sessions).limit(10).all()
```

Guidelines:

- Wrap multi-statement writes in `db.transaction(...)`; it is much faster and atomic.
- Treat results as `number | null` for any nullable column. Do not coerce NULL to 0.
- Keep SQL in `main/` or `analysis-engine/`; never import `better-sqlite3` in `shared/` or the renderer.
- Analysis-engine functions take an open handle and a `now` argument. They do not open the DB or read the clock, which keeps them testable.

## Settings are not in the database

Settings live in `<userData>/settings.json` (`src/main/settings/settings-store.ts`), written atomically (temp file + rename), so they survive Delete database and are readable when the database is broken:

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
| `tests/unit/store.test.ts`          | WAL and foreign keys on, migrations idempotent, rollback on failure, schema/migration drift |
| `tests/unit/importer.test.ts`       | Idempotent re-import, resume from checkpoint, NULL handling      |
| `tests/backend/analysis-engine/`, `tests/backend/pricing/` | Derived tables, pricing, re-pricing |
| `tests/unit/dashboard.test.ts`      | Aggregation queries and range handling                           |
| `tests/unit/boot.test.ts`, `store-reset.test.ts`, `database-delete.test.ts` | Recovery codes, newer-version guard, delete sequence |
| `tests/unit/retention.test.ts`, `store-summary.test.ts`, `settings-store.test.ts` | Retention, stored-data summary, settings shape |
| `tests/backend/sessions/labels.test.ts`, `detail.test.ts`, `tests/backend/integration/labels-survive-sync.test.ts` | User labels: defaults, all-or-nothing update, pruning, a sync never changes them |

Pattern: create a temp directory, `openStore(join(dir, 'x.db'))`, run the code, assert, delete the directory in `afterEach`. Use `tests/helpers/synthetic-history.ts` and `tests/fixtures/` for input. Never use a real user's history in tests.

## Checklist for a schema change

1. Edit `schema.ts` (follow the conventions above: NULL semantics, micro-dollars, CHECK constraints, indexes for new query paths).
2. Run `npm run db:generate` (pre-release) or add a numbered migration (post-release).
3. Update the importer or analysis engine that writes the new data.
4. Update dashboard queries and `ipc-contract.ts` types if the UI needs it.
5. Add or update tests, including the NULL case.
6. Delete your local dev database and run `npm run dev` to confirm a clean start.
7. Run `npm test` and `npm run typecheck`.
