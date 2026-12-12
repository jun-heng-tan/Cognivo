# Projects: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#5-source-map). The spec ([Projects_Spec.md](Projects_Spec.md)) states intent and the plan ([Projects_Plan.md](Projects_Plan.md)) the build order; where the code differs, the code is described.

Status: **Phase 1** (list backend). The detail (Phase 3), the UI (Phases 2 and 4) and CSV export (Phase 5) are not built yet.

## 1. Summary

- A **project** is the session's Project label (`session_labels.project_id` → `projects.name`). A session with no labels row yet is named after its folder (`projectName(cwd)`, `'Unknown'` when the folder is not known), as in Sessions. Names merge ignoring case and keep the label's spelling.
- Every figure comes from the hourly `usage_rollup`, plus `sessions` and the label tables. Nothing new is stored.
- Overview's Spend by project and the Projects list read the same function (`usageByProject`), so a project's cost on the list equals Overview's for the same range.
- Main computes every figure; the renderer only sorts, searches and formats.

## 2. Contract

Channel `projects:list` (`src/shared/contract/projects.ts`, schema in `projects.schema.ts`).

- **Request:** `{ selection: DashboardSelection }`, the Overview's selection (`today`, `7d`, `30d`, `all`, or `custom` from/to local days). The schema checks the shape; `parseDashboardRequest` then rejects a custom `from` after today and clamps a `to` after today.
- **Result:** `{ ok: true, data: ProjectListPage }` or `{ ok: false, error: 'no_consent' }`.
- **Order of checks:** consent first (a typed `no_consent`, even for garbage input), then validation. Invalid input throws `Invalid projects request`. The handler is registered with `{ db: true }`, so it rejects while a database reset runs.
- `ProjectListPage = { range: DashboardRangeInfo, hasSessions, rows: ProjectRow[] }`. `range` is the same object as the Overview's. `hasSessions` is false when no session is stored at all. `rows` are sorted by cost (highest first), then rows with a null cost, then rows without usage, ties by name; the renderer may re-sort.

## 3. List metrics

| Field | Definition |
|---|---|
| `name` | The label, else the folder name of unlabelled sessions. Never a folder path. |
| `kind` | `unused`: a project with no sessions (kept in Settings → Labels). `unknown`: named `Unknown` (ignoring case) and has at least one session with no folder. Otherwise `normal`. A project the user named "Unknown" with only real folders is `normal`. |
| `cost` | `{ microUsd, label: 'estimated', reason?, unpricedCount, incompleteCount }`. `microUsd` sums the rollup's priced cost (null when nothing is priced, never 0). `reason` is `costReason` when null (`unpriced`, `incomplete`, `pricing_unavailable`); when there is a value but some messages are unpriced or incomplete it is `unpriced` (first) or `incomplete`, which marks the cost as partial. |
| `change` | `{ value, previousMicroUsd, reason? }`. `value = (current − previous) / previous` as a fraction. Hidden (`value: null`) with a reason, checked in this order: `all_time` (All history), `partial` (either period has unpriced or incomplete messages, or the current cost is null), `no_previous` (previous cost null or 0). |
| Previous period | Same length, ending the moment the range starts: `len = to − from + 1 ms`, period `[from − len, from)`. Rollup hours count by `hour_start`. For a custom span of past days it is exactly the previous days; across a DST change it keeps the length in milliseconds, so it is not whole local days. |
| `tokens` | Input + output + cache read + cache write over the range. Null when any of the four kinds is unknown for the project (the Sessions rule). |
| `sessions` | Distinct sessions with usage in the range. |
| `activeDays` | Distinct local days (`range.timeZone`) of the rollup hours with usage in the range. |
| `lastActivity` | Latest `sessions.ended_at` (else the rollup hour) over the project's sessions with usage, **whatever the range**. Null only when the project never had usage. |
| `rating` | `{ avg, rated, of }` over sessions with usage in the range: `avg` is the mean of rated sessions only (null when none is rated), `of` counts all of them. |

A project with no usage in the range has `cost`, `change`, `tokens`, `sessions`, `activeDays` and `rating` null (shown as dashes); `lastActivity` is still set.

### Equality with the Overview

`getDashboardData` (Overview) and `listProjects` both call `usageByProject(db, {lo, hi})` with the same bounds from `resolveBounds`. Every Overview `byProject` row (top 8) has the same `microUsd` as the list row of that name; projects with a null cost have no Overview row. The list's `sessions` add up to Overview's headline sessions, and the number of rows with usage equals its headline project count.

## 4. Notes

- The list reads only project names; no titles or conversation text.
- `projectHours` returns one row per project per active hour, because SQLite cannot convert to an IANA time zone. Watch it on very large histories.

## 5. Source map

| File | Role |
|---|---|
| `src/shared/contract/projects.ts`, `projects.schema.ts` | Channel, request schema and result types. |
| `src/main/store/repositories/projects.ts` | `projectUsage`, `projectHours`, `projectRatings`, `projectLastActivity`, `projectCatalog` (all SQL). |
| `src/main/store/repositories/sessions.ts` (`anySessions`), `session-list.ts` (`unlabelledCwds`) | Empty state and folder fallbacks. |
| `src/main/domains/projects/name.ts` | `projectName`, `UNKNOWN_PROJECT`. |
| `src/main/domains/projects/usage.ts` | `nameOf`, `foldByName`, `addNullable`, `usageByProject` (shared with the Overview). |
| `src/main/domains/projects/list.ts` | `parseProjectListRequest`, `listProjects`, `getProjectList`. |
| `src/main/domains/dashboard/range.ts` | `resolveBounds`, `rangeInfo`, `previousPeriod`, `costReason`, buckets. |
| `src/main/ipc/projects.ts` | `registerProjectsHandlers`. |
| `src/preload/index.ts`, `src/renderer/src/lib/ipc.ts` | `projects.list`. |

## 6. Tests

| File | Covers |
|---|---|
| `tests/backend/store/repositories/projects.test.ts` | Totals per label, NULL sums, unlabelled fallback rows, rename, distinct hours, per-session ratings, last activity, unused and null-folder flags. |
| `tests/backend/domains/projects/list.test.ts` | Previous period per preset and custom, hidden-change reasons, partial and missing cost, dashes, kinds, case merge, active days across DST and in Kolkata, tokens, rating, equality with the Overview, sort, empty state, consent gate and validation. |
| `tests/backend/domains/dashboard/range.test.ts` | `previousPeriod` bounds. |
| `tests/backend/domains/dashboard/dashboard.test.ts` | Overview spend by project by label. |
| `tests/backend/ipc/register.test.ts`, `tests/shared/contract*.test.ts` | Registration, trust, reset guard, channel count, schema and type agreement. |
