# Usage rollup: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#7-source-map). Cost itself is priced per message: see [Derived_Cost_Implementation.md](Derived_Cost_Implementation.md).

## 1. Summary

- `usage_rollup` is a **derived** table: a pre-aggregated summary so the dashboard does not scan every `api_messages` row on each load. It is safe to delete and rebuild.
- One row per **UTC hour × session × model**. The primary key is `(hour_start, session_id, model_key)`.
- Its only source is `api_messages` (filled by the importer from Claude Code's JSONL history). Nothing is imported into it directly.
- It is rebuilt **per session**, not per hour: every row of an affected session is deleted and regenerated.
- The dashboard reads it for first-activity date, cost over time, spend by model, spend by project and range totals. The Projects list reads it for per-project figures, through the same query as Overview's spend by project.

## 2. Row shape

| Column | Meaning |
|---|---|
| `hour_start` | UTC hour of `occurred_at`, ISO string. Messages with an unparseable timestamp are skipped. |
| `session_id` | FK to `sessions`, `ON DELETE CASCADE`. |
| `model_key` | `normalizeModelId(model)`, or `'unknown'` when the message has no model. |
| `request_count` | Number of API messages in the bucket. |
| `input_tokens`, `output_tokens`, `cache_creation_tokens`, `cache_read_tokens` | Sums of the non-null values. `NULL` when every contributing message is `NULL` for that field. |
| `cost_micro_usd` | Sum of `derived_cost_micro_usd` over messages with `cost_status` `priced` or `fallback`. `NULL` when there are none. |
| `unpriced_count` | Messages with `cost_status = 'unpriced'` (no price for their model). |
| `incomplete_count` | Messages with `cost_status = 'incomplete'` (missing a token count). |
| `computed_at` | When the row was built (`now` is passed in by the caller; no clock in the engine). |

Indexes: `hour_start` and `session_id`.

### Models and sessions

The model is part of the row key, not a property of the session:

- One model for the whole hour: one row for that hour.
- Switching models within an hour: one row per model for that hour.
- Across hours: one row per hour per model the session used.

## 3. Where the data comes from

`recomputeUsageRollup(db, { sessionIds?, now })` in `src/analysis-engine/usage-rollup.ts`. For each session (all sessions when `sessionIds` is omitted), inside one transaction:

1. Skip ids not present in `sessions`.
2. `DELETE FROM usage_rollup WHERE session_id = ?`.
3. Read the session's `api_messages` ordered by `occurred_at, message_id`.
4. Group by `(hourOf(occurred_at), normalizeModelId(model))`.
5. Insert one row per group.

Token and cost values on the messages are already set by the time this runs (pricing runs first).

## 4. When it is rebuilt

| Trigger | Code | Sessions rebuilt |
|---|---|---|
| Sync (import worker, after import) | `recomputeStale` | Sessions touched by the import ∪ sessions that have messages but no rollup rows or no `session_metrics` row ∪ (when pricing is present) sessions with an uncosted message. |
| Full rebuild | `recomputeStale` with `touchedSessionIds === null` | All sessions. |
| Repair pass after a failed import | `recompute([])` in the import worker | Only sessions found incomplete. |
| Reprice | `repriceAll` | Each session, right after its messages are re-priced, in the same transaction. |

Because the whole session is rewritten, an active session that has run for five hours is rebuilt as five hours of rows each time it receives new messages. Sessions the sync did not touch are left alone. Delete-and-rewrite stays correct if old messages are re-parsed or repriced.

## 5. Where it is used

`src/main/domains/dashboard/dashboard.ts` (with `period/range.ts`) reads `usage_rollup` for:

- the first-activity date (`MIN(hour_start)`)
- the cost-over-time series (`SUM(cost_micro_usd)` by hour)
- spend by model (grouped by `model_key`)
- spend by project (see below)
- totals for a date range

**Spend by project** groups by the session's **Project label** (`session_labels.project_id` → `projects.name`). A session with no labels row yet uses its folder name (`projectName(cwd)`, `'Unknown'` when the folder is unknown), as Sessions does, and names merge ignoring case with the label's spelling. The query is `projectUsage` in `src/main/store/repositories/projects.ts`, folded by `usageByProject` in `src/main/domains/projects/usage.ts`. The Projects list (`src/main/domains/projects/list.ts`) uses the same function, so its cost per project equals Overview's for the same range. Only projects with a priced cost get a row; the headline "Projects" count is the number of project names with usage in the range.

Since the switch from folder to label (the Projects feature):

1. A renamed project, or a session moved to another project in Sessions, shows under its label.
2. Two folders with the same label are one row; a folder whose sessions carry different labels splits.
3. The headline count includes `Unknown` and projects whose usage is all unpriced.
4. Unlabelled sessions still use the folder name, so figures stay the same until a label changes.

The renderer never calculates money from it; it only formats micro-dollars.

## 6. Notes

- `NULL` is meaningful: a `NULL` token or cost sum means "unknown", never `0`. Consumers must not coalesce it to zero.
- Rows with `unpriced_count` or `incomplete_count` above zero mean `cost_micro_usd` understates the real cost for that bucket.

## 7. Source map

| File | Role |
|---|---|
| `src/main/store/schema.ts` (`usageRollup`) | Table definition, key and indexes. |
| `src/analysis-engine/usage-rollup.ts` | `recomputeUsageRollup`, bucketing and sums. |
| `src/analysis-engine/recompute-stale.ts` | Chooses which sessions to rebuild after a sync. |
| `src/analysis-engine/reprice.ts` | Rebuilds a session's rollup after repricing. |
| `src/main/worker/import-worker.ts` | Calls `recomputeStale` after import and for the repair pass. |
| `src/main/domains/dashboard/dashboard.ts` | Reads the table for the dashboard. |
| `src/main/domains/period/range.ts` | Range bounds, buckets and the previous period. `costReason` is in `src/main/common/cost-reason.ts`. |
| `src/main/store/repositories/projects.ts` | Per-project rollup queries (by Project label). |
| `src/main/domains/projects/usage.ts` | `usageByProject`, shared by the Overview and the Projects list. |
| `src/shared/model-id.ts` | `normalizeModelId` used for `model_key`. |
| `tests/backend/analysis-engine/usage-rollup.test.ts` | Rollup tests. |
