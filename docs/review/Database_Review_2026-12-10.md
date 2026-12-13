# Database Architecture & Schema Review — 2026-12-10

Scope: the SQLite schema (`src/main/store/schema.ts`, `migrations/0000_init.sql`), connection and migration setup (`store/db.ts`, `store/migrate.ts`), and the query paths that read and write it (importer, analysis engine, dashboard, sessions, retention, labels, pricing). Code style and non-database concerns are out of scope. No project code or schema was modified.

Method: the DDL and docs were read in full and every query site was catalogued. Plans were checked with `EXPLAIN QUERY PLAN` on a scratch database built from `0000_init.sql`. That database was empty and had no `ANALYZE` statistics, so the plans show index *eligibility*, not costs on real data.

## Summary

The design is sound for a local-first analytics store. Data is split into three kinds (imported, derived, user). Natural primary keys make re-import idempotent. NULL means "not available", money is stored as integer micro-dollars, and enums use `CHECK`. Every child foreign-key column is indexed, so cascades stay cheap. WAL mode with a separate `query_only` read handle is the right concurrency model. Batch checkpoints commit atomically with `bytes_read`.

The risks are in a few specific places:
- The migration runner will damage data on the first post-release migration that rebuilds a table.
- Timestamps are stored as raw source text, but every range query and the retention logic rely on comparing them as text.
- A full recompute holds the write lock for its whole run.
- "Project" means two different things in two screens.

Index coverage is also misaligned: about eight indexes no query uses, while two real query paths scan the whole table.

| # | Finding | Impact | Effort | Status |
|---|---------|--------|--------|--------|
| 1 | Migration runner: `PRAGMA foreign_keys=OFF` is a no-op inside its transaction, so a table rebuild cascade-deletes child rows | High | S | Done |
| 2 | Timestamps stored verbatim; text-order comparisons and rollup bucketing assume one canonical format | High | S | — |
| 3 | Full recompute holds one write transaction over all sessions; the three derived steps commit separately | High | S–M | — |
| 4 | "Project" has two sources of truth: the dashboard groups by `cwd`, the Sessions list by `session_labels.project_id` | Medium–High | S | — |
| 5 | About eight unused or redundant indexes, four of them on the two highest-volume tables | Medium | S | — |
| 6 | Missing indexes on real query paths: `tool_events.occurred_at`, the retention `COALESCE` and per-session ordered reads | Medium | S | — |
| 7 | File never shrinks after retention; no `auto_vacuum`, `optimize` or WAL size limit | Medium | S | — |
| 8 | Migration version is the file's position, not its number | Medium | S | — |
| 9 | Session metrics are aggregated in JS by loading every message row | Low–Medium | S | — |
| 10 | Integrity gaps: no range checks, unchecked `*_reason` enums, unenforced cross-column rules | Low | S | — |
| 11 | Reserved `session_metrics` signal columns (8 columns, always NULL) | Low | S | — |
| 12 | Sessions list sorts with a temp B-tree and pages with `OFFSET` | Low (opportunity) | S | — |

Several of the fixes (items 5, 6, 7, 10, 11) are cheapest **now**. The pre-release policy regenerates `0000_init.sql` and developers delete local databases. After release, each one needs a migration, and some (such as `auto_vacuum`) need a full `VACUUM`.

---

## High impact

### 1. Table-rebuild migrations will cascade-delete data
**Issue.** `migrate()` (`store/migrate.ts:65-75`) runs each migration inside `db.transaction(...)` on a connection where `openStore` has already set `foreign_keys = ON`. SQLite's `ALTER TABLE` cannot change constraints, column types or most column definitions, so drizzle-kit generates the "12-step" rebuild for those changes: `PRAGMA foreign_keys=OFF; CREATE __new_x; INSERT … SELECT; DROP TABLE x; ALTER … RENAME; PRAGMA foreign_keys=ON;` (confirmed in `drizzle-kit/bin.cjs:25198-25247`). SQLite documents `PRAGMA foreign_keys` as a **no-op inside a transaction**. With FKs still on, `DROP TABLE sessions` (or `api_messages`, `turns`, …) does an implicit `DELETE`, which fires every `ON DELETE CASCADE`.

**Why it matters.** The first post-release migration that touches `sessions` would delete all messages, tool events, turns, metrics, rollups and **user labels, ratings and notes**. User data cannot be rebuilt. The transaction commits successfully, so nothing reports a failure.

**Recommendation.**
- In `migrate()`, turn FKs off **outside** the transaction: `PRAGMA foreign_keys=OFF` → `BEGIN` → statements → `PRAGMA foreign_key_check` (throw if it returns any rows) → set `user_version` → `COMMIT` → `PRAGMA foreign_keys=ON`.
- Strip or ignore the `PRAGMA foreign_keys` lines drizzle emits.
- Add a test to `tests/backend/store/connection.test.ts`: apply a synthetic migration that rebuilds `sessions` on a populated database, and assert that the child rows and `session_labels` survive.

**Status: done (2026-12-13).** Notes:
- **Runner.** `migrate()` now reads the current `foreign_keys` setting, turns it off **outside** the transaction, runs the statements, runs `PRAGMA foreign_key_check` (any row throws and rolls back, naming only the tables and the count), sets `user_version`, commits, and restores the setting in a `finally`. The restore happens on failure too, and an already-off connection stays off.
- **drizzle pragmas.** `stripForeignKeyPragmas` removes the `PRAGMA foreign_keys=OFF/ON` lines drizzle-kit emits around a rebuild, because the runner owns that setting.
- **Tests** (`tests/backend/store/connection.test.ts`, "foreign keys during migrations"): a drizzle-shaped rebuild of `sessions` on a populated database keeps `api_messages`, `session_tags` and the `session_labels` rating and note (confirmed to fail before the fix, with the children deleted); a migration that leaves an orphan row throws, rolls back and restores `foreign_keys`; the prior setting is kept on success and on failure; and the pragma stripping leaves other SQL alone.
- **Docs.** `docs/architecture/Database.md` "Migrations" describes the new sequence.
- **Not done.** Finding 8 (version from the file prefix, migration ledger) touches the same function and is still open.

### 2. Timestamps are stored verbatim but compared as text
**Issue.** The parser passes `rec.timestamp` through unchanged (`importer/parser/index.ts:20`, `str()`). The stored columns are `api_messages.occurred_at`, `tool_events.occurred_at`, `turns.prompted_at`, `compactions.occurred_at` and `sessions.started_at`/`ended_at`. All the following rely on one exact format (`YYYY-MM-DDTHH:MM:SS.sssZ`):
- every range filter (dashboard, Sessions date filter)
- the session `MIN`/`MAX` merge (`import.ts:269-272`)
- retention's `COALESCE(ended_at, started_at) < ?`
- turn assignment (`prompted_at <= @at ORDER BY prompted_at`)

Bounds are built with `toISOString()`. Only the rollup normalises, through `Date.parse` in `hourOf`. There is no `CHECK` on the format.

**Why it matters.**
- A value without milliseconds (`…:00Z`) or with an offset (`+08:00`) sorts in the wrong place. The error is up to hours with an offset, so retention can delete or keep the wrong sessions and turn assignment can drift.
- `recomputeUsageRollup` silently **drops** messages whose timestamp does not parse (`usage-rollup.ts:74-75`, `if (hour === null) continue`), but `session_metrics` still counts them. Overview totals then disagree with the Sessions list.
- A session made up only of such messages never gets rollup rows. `findIncompleteSessions` (`recompute-stale.ts:36`) then selects it for recompute on every run, forever.

Claude Code writes canonical UTC today, so this is latent. It is a single point of failure against format drift, which the importer is otherwise built to tolerate.

**Recommendation.**
- Normalise at the import boundary: parse, then store `new Date(t).toISOString()`. Store NULL, never raw text, when parsing fails, and count it in `linesSkipped`.
- Add a cheap shape check on each timestamp column, for example `CHECK (occurred_at GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9].[0-9][0-9][0-9]Z')`. Do it now, while the baseline can be regenerated.
- `api_messages.occurred_at` is `NOT NULL`. Either keep that and reject the row, or make the column nullable and have the rollup report "undated" counts explicitly rather than drop them.

### 3. Full recompute holds the write lock for the whole run
**Issue.** With `touched === null` (a repair pass or first import), three steps each run one transaction over **every** session:
- `priceSessionMessages` (`price-messages.ts:45-73`)
- `recomputeSessionMetrics` (`session-metrics.ts:110-141`)
- `recomputeUsageRollup` (`usage-rollup.ts:68-107`)

The three are separate transactions, so a reader can see new metrics with an old rollup in between. Main-process writes (label edits, bulk edit, retention save) wait at most `busy_timeout = 5000` ms before returning `busy`.

**Why it matters.** Recompute time grows with history size. For a heavy user, a repair pass will exceed 5 s, and every label save fails with `busy` until it ends. The gap between commits can also show Overview and Sessions disagreeing.

**Recommendation.** Use the per-session shape `repriceAll` already has (`reprice.ts:33-39`): one transaction per chunk of N sessions (for example 100–200), and inside it price → metrics → rollup for those sessions. The lock is then held for a bounded time, derived data for a session is always consistent, and a cancel or crash loses at most one chunk.

### 4. "Project" has two sources of truth
**Issue.** The data model makes `session_labels.project_id` the canonical project. It is required, user-editable, and never overwritten by sync, and the Sessions list filters by it. The Overview "Spend by project" chart instead groups `usage_rollup ⨝ sessions` by `s.cwd` and derives a name in JS (`dashboard.ts:223-243`, `projectName`).

**Why it matters.** When a user moves a session to another project, the Sessions list reflects the change but the Overview chart does not. Two folders with the same last path segment are also merged into one dashboard project.

**Recommendation.** Join `usage_rollup → session_labels → projects` and group by `project_id`. Sessions that have no label row yet (before `syncLabels` runs) can fall back to an "Unassigned" bucket. This also removes the JS merge step. `session_labels_project_id_idx` already supports the join.

---

## Medium impact

### 5. Unused and redundant indexes
**Issue.** A search of every query in `src/main` and `src/analysis-engine`, plus the plan checks, found no query that uses these indexes:

| Index | Why it is unused |
|---|---|
| `usage_rollup_hour_start_idx` | Duplicates the leading column of the PK `(hour_start, session_id, model_key)` |
| `api_messages_model_idx` | No query filters or joins on `model` (pricing groups by it after filtering on `cost_status`) |
| `api_messages_occurred_at_idx` | `occurred_at` appears only in per-session `ORDER BY`, which uses `session_id_idx` |
| `tool_events_tool_name_idx`, `tool_events_file_path_hash_idx` | Tool and rework analysis runs in JS; there are no SQL predicates on these columns |
| `sessions_source_path_idx` | The only join is `f.path = s.source_path`, which uses the `source_files` PK |
| `session_metrics_cost_idx`, `session_metrics_error_count_idx` | The list starts from `sessions` and LEFT JOINs metrics, so ORDER BY cannot use them (plan: `USE TEMP B-TREE FOR ORDER BY`) |

**Why it matters.** `api_messages` and `tool_events` are the highest-volume tables, and every import upsert maintains each of their indexes. Unused indexes slow ingest, enlarge the file, and widen the planner's choices with no benefit.

**Recommendation.** Remove them from the baseline. Re-add one only together with the query that needs it, as the checklist in `Database.md` already asks ("indexes for new query paths"). Keep `api_messages_cost_status_idx` only in the partial form described in item 6.

### 6. Missing indexes on real query paths
| Query | Current plan | Recommended index |
|---|---|---|
| Dashboard tool-error rate, `tool_events WHERE occurred_at BETWEEN … AND is_error IS NOT NULL` (`dashboard.ts:327-332`) | `SCAN tool_events` on every dashboard load | `tool_events(occurred_at, is_error) WHERE is_error IS NOT NULL` (partial, covering). Better: add `error_count` per hour to `usage_rollup` and drop the query |
| Retention preview/apply and stored-data summary, `COALESCE(ended_at, started_at)` (`retention/index.ts:23`, `store/summary.ts:43-44`) | `SCAN sessions` | Expression index `sessions(COALESCE(ended_at, started_at))`. It can replace `sessions_ended_at_idx`, which nothing else uses |
| Per-session ordered message reads, `WHERE session_id=? ORDER BY occurred_at, message_id` (rollup, `calls.ts:14-19`) | session index, then sort | Replace `api_messages_session_id_idx` with `(session_id, occurred_at)`. It still serves the FK and cascades |
| Pricing work queue, `WHERE cost_status IS NULL` (`price-messages.ts:27-39`) | Full-width, low-cardinality `cost_status` index | Partial `api_messages(session_id) WHERE cost_status IS NULL`. It stays almost empty in steady state |

The composite and expression changes replace existing indexes rather than add new ones, so write cost does not increase.

### 7. The database file never shrinks, and there is no routine maintenance
**Issue.** No code runs `VACUUM`, `auto_vacuum`, `PRAGMA optimize`, `ANALYZE` or `journal_size_limit` (confirmed by search).

**Why it matters.**
- Retention deletes rows, but the freed pages stay in the file. The "Stored data size" in Data & privacy (`summary.ts:35`) does not go down after the user shortens retention, which looks like a privacy bug.
- Without statistics, the planner guesses between overlapping indexes. It already picks `usage_rollup_hour_start_idx` over the PK.
- A long dashboard read can hold the WAL open, and the `-wal` file then grows without bound.

**Recommendation.**
- Set `PRAGMA auto_vacuum = INCREMENTAL` in the baseline. It must be set before any table exists: cheap now, a full `VACUUM` later. Run `PRAGMA incremental_vacuum` after `applyRetention` deletes rows.
- Run `PRAGMA optimize` when closing the worker and write connections, which is SQLite's recommended low-cost statistics upkeep.
- Set `PRAGMA journal_size_limit` (for example 64 MB) in `openStore`.

### 8. Migration version comes from the file's position
**Issue.** `loadMigrations` sorts files by their numeric prefix and assigns `version = index + 1` (`migrate.ts:31-33`). The prefix itself is ignored. The database records only `user_version`, with no record of names or checksums.

**Why it matters.** After release, a gap, a duplicate prefix, or a migration inserted during a merge silently shifts every later version. Then a database skips a migration or re-applies one. An edited migration that has already been applied cannot be detected.

**Recommendation.** Derive the version from the prefix (`Number(m[1]) + 1`) and fail on gaps or duplicates. Optionally, keep a small `schema_migrations(version, name, sha256, applied_at)` ledger and verify the checksums of applied migrations at boot. Add this before the first release, when the pre-release regeneration policy ends.

---

## Low impact and opportunities

### 9. Session metrics are aggregated in JS
**Issue.** `recomputeSessionMetrics` loads every `api_messages` row for each session and sums it in JS (`session-metrics.ts:74-78`, `33-57`).

**Why it matters.** Memory and time grow with message count, and this sits inside the long transaction from item 3.

**Recommendation.** Compute the totals in one grouped query per chunk. Use `SUM` for token totals. Keep the "NULL if any is NULL" rule with `CASE WHEN COUNT(col) = COUNT(*) THEN SUM(col) END`, and compute the priced cost with `SUM(...) FILTER (WHERE cost_status IN ('priced','fallback'))`. The rollup's JS bucketing can stay, because `normalizeModelId` is JS. Storing a normalised `model_key` on `api_messages` at pricing time would let the rollup also become a single `INSERT … SELECT … GROUP BY`.

### 10. Integrity gaps the schema could enforce
- **No range checks.** Token, count, duration and cost columns accept negative values, and `bytes_read` can exceed `size_bytes`. Add `CHECK (x IS NULL OR x >= 0)` on the counters. A negative value only ever comes from a parser bug, and the check catches it at the write.
- **Unchecked enums.** `cost_reason` has a `CHECK`, but `error_count_reason` and the other `*_reason` columns do not. Add `CHECK`s for the values the app itself writes. Leave source-defined values such as `compactions.trigger` unchecked.
- **Unenforced cross-column rules.** Two documented rules could be enforced: `cost_micro_usd IS NULL ⇔ cost_reason IS NOT NULL`, and `cache_creation_tokens ≥ 5m + 1h` when the split is present. Each is one table-level `CHECK`.
- **Label names.** Blank or whitespace-only names are not rejected. Add `CHECK (length(trim(name)) > 0)` on the four name tables.

### 11. Reserved `session_metrics` columns
**Issue.** `session_metrics` has eight columns that are always NULL or `not_computed_yet`: four `*_count`/`*_reason` pairs plus `health_group`/`health_reason`.

**Why it matters.** They widen every row and every metrics read, and they fix a design before it exists.

**Recommendation.** Pre-release, regenerating the baseline makes adding them later free. Drop them now and add them with the feature that computes them.

### 12. Sessions list paging (opportunity, at scale only)
**Issue.** Every page sorts the filtered set (`ORDER BY started_at IS NULL, started_at DESC, …`; plan: `SCAN s` + temp B-tree) and uses `LIMIT/OFFSET` (`queries.ts:261-276`). The `NOT EXISTS session_labels` cwd lookup and four name-table scans also run on every request.

**Why it matters.** This is negligible at thousands of sessions. It grows linearly with history and page depth.

**Recommendation.** No action needed now. If the list ever feels slow, add an expression index matching the default sort, `sessions(started_at IS NULL, started_at DESC, session_id)`, and switch to keyset pagination on `(started_at, session_id)`.

---

## Considered and not recommended
- **Integer surrogate keys instead of text natural keys.** They would save space in child tables and indexes, but they would lose free idempotency on re-import and add a lookup on every upsert. That is not worth it at local scale.
- **Merging `projects` / `tasks` / `tags` / `task_types` into one `labels(kind, name)` table.** The four tables look alike, but their FK semantics differ (RESTRICT, SET NULL, many-to-many), and separate tables keep those rules declarative.
- **A daily or per-project rollup on top of `usage_rollup`.** The hourly grain with the `hour_start` prefix already serves every dashboard range. Revisit only if profiling shows a need.
- **Foreign keys from `source_files` or `subagent_runs.tool_use_id`.** Leaving them out is a documented, correct decision; the referenced row may legitimately be missing.

## Suggested order
1. Items **1** and **8** (migration runner), before the first release. They are the only findings that can lose user data.
2. Item **2** (timestamp normalisation and CHECK), together with the baseline clean-up from items **5, 6, 7, 10 and 11** in one `db:generate`, while regenerating is still free.
3. Item **3** (chunked recompute), then **4** (project source of truth).
4. Items **9** and **12** as needed.
