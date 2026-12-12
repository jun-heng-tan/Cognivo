# Projects: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#6-source-map). The spec ([Projects_Spec.md](Projects_Spec.md)) states intent and the plan ([Projects_Plan.md](Projects_Plan.md)) the build order; where the code differs, the code is described.

Status: **Phase 5** (list backend, list UI, detail backend, detail UI, CSV export).

## 1. Summary

- A **project** is the session's Project label (`session_labels.project_id` → `projects.name`). A session with no labels row yet is named after its folder (`projectName(cwd)`, `'Unknown'` when the folder is not known), as in Sessions. Names merge ignoring case and keep the label's spelling.
- Every figure comes from the hourly `usage_rollup`, plus `sessions` and the label tables. Nothing new is stored.
- Overview's Spend by project and the Projects list read the same function (`usageByProject`), so a project's cost on the list equals Overview's for the same range.
- Main computes every figure; the renderer only sorts, searches and formats.
- The detail (`projects:detail`) picks the project's sessions with the same key (`nameOf`, ignoring case), so it covers exactly the sessions of its list row and the Overview.

## 2. Contract

Channel `projects:list` (`src/shared/contract/projects.ts`, schema in `projects.schema.ts`).

- **Request:** `{ selection: DashboardSelection }`, the Overview's selection (`today`, `7d`, `30d`, `all`, or `custom` from/to local days). The schema checks the shape; `parseDashboardRequest` then rejects a custom `from` after today and clamps a `to` after today.
- **Result:** `{ ok: true, data: ProjectListPage }` or `{ ok: false, error: 'no_consent' }`.
- **Order of checks:** consent first (a typed `no_consent`, even for garbage input), then validation. Invalid input throws `Invalid projects request`. The handler is registered with `{ db: true }`, so it rejects while a database reset runs.
- `ProjectListPage = { range: DashboardRangeInfo, hasSessions, rows: ProjectRow[] }`. `range` is the same object as the Overview's. `hasSessions` is false when no session is stored at all. `rows` are sorted by cost (highest first), then rows with a null cost, then rows without usage, ties by name; the renderer may re-sort.

### `projects:detail`

- **Request:** `{ selection: DashboardSelection, project: string }` (`projectDetailRequestSchema`; project 1 to 1000 characters, because folder names are not bound by the label length limit). Same range rules as the list.
- **Result:** `{ ok: true, data: ProjectDetail }`, `{ ok: false, error: 'no_consent' }` or `{ ok: false, error: 'not_found' }`.
- **Order of checks:** consent, then validation (invalid input throws `Invalid projects request`), then the name. Registered with `{ db: true }`.
- **`not_found`:** no project has the name, compared ignoring case against every label (kept ones included) and the folder names of unlabelled sessions (`projectIndex`). So a project renamed or deleted in Labels while its detail is open gives `not_found` (PD7). An unused project is found: `kind: 'unused'`, `headline: null`, empty sections.

### `projects:export`

- **Request:** `{ kind: 'list', selection, search }` (search at most 200 characters, the search box's limit) or `{ kind: 'detail', selection, project }` (`projectExportRequestSchema`, a union on `kind`). Same range rules as the list.
- **Result:** `{ ok: true, status: 'saved', path }`, `{ ok: true, status: 'cancelled' }`, `{ ok: false, error: 'no_consent' }` or `{ ok: false, error: 'not_found' }` (detail only).
- **Order:** consent, then validation (invalid input throws `Invalid projects request`), then the figures are read and the CSV is built (`not_found` returns without a dialog), then the save dialog, then the write. Every database read happens before the first `await`, so the `{ db: true }` reset guard covers it. A failed write rejects with the fixed message `Export failed` (no path or OS text crosses IPC).
- **Dialog:** `showSaveDialog` in `src/main/ipc/index.ts` (default folder Downloads, CSV filter) is injected through `ProjectsIpcDeps.exportDeps` with `writeFile` (`fs/promises`, UTF-8), like the Sources folder dialog. It reads `dialog.showSaveDialog` at call time, so the e2e spec replaces it through `app.evaluate`.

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

## 3a. Detail metrics

Sessions: the project's sessions **with usage in the range** feed every section, with their **in-range** rollup figures (PD10). When there is none, `headline` is null and the sections are empty; `costSeries.buckets` still lists every bucket with nulls.

| Field | Definition |
|---|---|
| `name`, `kind` | As on the list. |
| `firstActivity` / `lastActivity` | Whatever the range: earliest `sessions.started_at` (else rollup hour) / latest `sessions.ended_at` (else rollup hour) over sessions with usage. `lastActivity` equals the list's. |
| `headline.cost`, `change`, `tokens.total`, `sessions`, `activeDays`, `rating` | Same rules as the list and equal to the list row for the same range (folded from the same rollup rows; the previous period reads the project's rollup rows in `previousPeriod`). |
| `headline.tokens` | Input, output, cache read, cache write sums (a kind is null only when every row lacks it); `total` null when any kind is null (OD6). |
| `headline.avgCostPerSession` | `cost.microUsd ÷ sessions`, rounded; null when cost is null. Partial when cost is partial. |
| `headline.errorRate` (PD11) | The Overview rule (`toolErrorCounts`) limited to the project's sessions: `errored ÷ toolCalls` over tool calls with a known outcome whose call time is in the range. A rejected call stored with `is_error = 1` counts (the Sessions Calls view counts it as rejected instead). Null with `no_tool_calls` when there is none. |
| `headline.cacheHitRate` | cache read ÷ (input + cache read + cache write); null when one of them is null or the sum is 0. Same per model. |
| `headline.costPerActiveHour` / `costPer100Lines` (PD12) | Over sessions **started** in the range (All history: any start) that have a whole-session cost (`session_metrics.cost_micro_usd`) and the measure: `Σcost ÷ (Σ measured_api_duration_ms ÷ 3 600 000)` and `Σcost ÷ (Σ(lines added + lines removed) ÷ 100)`; lines need both counts. `microUsd` null with `reason: 'no_measure'` when no session has the measure or it sums to 0. `sessions` is how many counted. |
| `costSeries` | `buildBuckets`/`bucketKeys` in the range's time zone (PD3: hourly for Today and a one-day custom range, daily up to 120 days, weekly beyond). `models` ordered by priced cost (unpriced-only models last); each bucket has `microUsd` (priced total, null when nothing priced) and `byModel` aligned with `models`. |
| `byModel` | Per model: `cost` (`ProjectCost`), `share` of the project's priced cost, tokens by kind, cache hit rate, `microUsdPerMTokens = cost × 10⁶ ÷ tokens.total` (null when either is null or tokens are 0). Cost highest first, null last. |
| `byTask` | One row per task plus **None** (sessions without a task), with sessions, in-range cost, tokens and rating. A session has at most one task, so the rows add up to the headline. |
| `byTaskType`, `byTag` | A session adds to each of its values, so rows can add up to more than the headline. **None** holds sessions without any value. Sort: cost highest first, null cost next, then name; None last. A None row appears only when it has sessions. |
| `topSessions` | Top 5 by in-range cost, null cost last, ties newest start first. |
| `sessions` | Every in-range session, newest start first (unknown start last): id, title (user's, else Claude Code's ai-title), start, task, task types, tags, rating, in-range cost and tokens. |
| `skills` (PD13) | Top 5 by uses, then attributed cost, then name. Attribution (`attributeSkills`) runs over each **whole** session (a run's parent call may be outside the range); then only responses whose rollup hour (`hourOf`) is in the range count, and calls made by them. `uses` = Skill calls, names merged per session with `matchCalledSkills` against that session's attributed skills. `sessions` = sessions that called or were attributed it. `cost` = `costFigure` of its in-range responses (subagents included), or null with `no_responses` when only called. |
| `subagents` | Runs with at least one in-range response, counted per `agent_type` (null kept as its own row). Runs highest first, then type, null last. |

## 3b. CSV export

The files format the same `listProjects` and `projectDetail` results as the page (`src/main/domains/projects/csv.ts`), so every number equals the page. No conversation text: only the session title and project, task, task type and tag names (spec §3).

**Rules for every column**

- Unknown values are **empty cells, never 0**. A list row without usage in the range has every figure empty.
- `cost_usd` and `previous_cost_usd`: exact USD from integer micro-dollars (`12.3456`, `0.000001`, `0`), trailing zeros trimmed, no `$`, no separators.
- Dates: ISO 8601 UTC with milliseconds and `Z` (`2026-10-30T17:00:00.000Z`).
- Token counts, sessions, days and ratings: integers.
- `cost_status` (always filled): `complete`, `partial_unpriced`, `partial_incomplete` (a value that leaves out some messages), `unpriced`, `incomplete`, `pricing_unavailable` (no value), `no_usage` (no usage in the range).
- `task_types` and `tags`: names joined with `; `.

**List file:** one row per project matching the search (`matchesProjectSearch`), in main's order (cost highest first), whatever the on-screen sort.

| # | Column | Source (`ProjectRow`) | Empty when |
|---|---|---|---|
| 1 | `project` | `name` | never |
| 2 | `project_kind` | `kind` (`normal`, `unknown`, `unused`) | never |
| 3 | `cost_usd` | `cost.microUsd` | no usage, or cost not available |
| 4 | `cost_status` | `cost` | never |
| 5 | `cost_change_pct` | `change.value × 100`, one decimal (`23.4`, `-8.1`) | no usage, or change hidden |
| 6 | `cost_change_status` | `change.reason` (`all_time`, `no_previous`, `partial`); `no_usage` without usage | the change is shown |
| 7 | `previous_cost_usd` | `change.previousMicroUsd` | All history, nothing priced, no usage |
| 8 | `tokens_total` | `tokens` | no usage, or a token kind unknown |
| 9 | `sessions` | `sessions` | no usage |
| 10 | `active_days` | `activeDays` | no usage |
| 11 | `last_activity` | `lastActivity` (whatever the range) | never had usage |
| 12 | `avg_rating` | `rating.avg`, two decimals at most | no usage, or none rated |
| 13 | `rated_sessions` | `rating.rated` | no usage |
| 14 | `range_start` | `range.fromIso` | All history |
| 15 | `range_end` | `range.toIso` | never |

**Detail file:** one row per session of the project with usage in the range (`ProjectDetail.sessions`, newest start first), with its in-range figures (PD10).

| # | Column | Source (`ProjectSessionRow`) | Empty when |
|---|---|---|---|
| 1 | `session_id` | `sessionId` | never |
| 2 | `started_at` | `startedAt` | unknown |
| 3 | `title` | `title` (the user's title, else Claude Code's ai-title) | none |
| 4 | `project` | the project's name | never |
| 5 | `task` | `task` | none |
| 6 | `task_types` | `taskTypes` | none |
| 7 | `tags` | `tags` | none |
| 8 | `rating` | `rating` (1 to 5) | not rated |
| 9 | `cost_usd` | `cost.microUsd` | cost not available |
| 10 | `cost_status` | `cost` | never |
| 11 | `tokens_total` | `tokens` | a token kind unknown |
| 12–15 | `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` | `tokensByKind` | that kind unknown |
| 16 | `range_start` | `range.fromIso` | All history |
| 17 | `range_end` | `range.toIso` | never |

Project-level figures that are not per session (error rate, cost per active hour, cost per 100 lines) are not in the detail file.

**File format**

- UTF-8 with a BOM (so Excel reads non-ASCII names), CRLF line endings, the last record also ends with CRLF, header always present.
- RFC 4180 quoting: a cell with `"`, `,`, CR or LF, or leading or trailing whitespace is quoted, inner quotes doubled.
- CSV injection guard: a **text** cell starting with `=`, `+`, `-`, `@`, tab or CR gets a leading `'`. Number cells are not guarded, so `-8.1` stays a number.
- Default name (local today in main's zone): `cognivo-projects-<range>-<YYYY-MM-DD>.csv` or `cognivo-project-<name>-<range>-<YYYY-MM-DD>.csv`. `<range>` is `today`, `7-days`, `30-days`, `all-history` or `<from>-to-<to>`; `<name>` keeps `[A-Za-z0-9._-]`, other runs become `-`, at most 60 characters, `project` when nothing is left.

**UI:** `useProjectExport` runs the export. Saved: toast "Exported projects" or "Exported sessions of “name”" with "Saved as <file name>". Cancelled: toast "Export cancelled" / "No file was saved.". A failure: an inline error banner "The CSV could not be saved. Choose Export CSV to try again." (errors are not toasts). `no_consent` calls the page's consent handler.

## 4. List UI

- **Route and state.** Sidebar item **Projects** in the See group after Sessions (`app/nav.ts`). Shell owns `useProjectsState` (sort, search, open project; in memory), so leaving the page and coming back keeps sort and search. The sidebar item closes an open project, as Sessions does.
- **Range.** The page uses the Overview's range and the same `PeriodControl` instance config (PD2): changing it on either page changes both, and it is saved like the Overview's. Each page reports the span main resolved (`onRangeLoaded`) for the label beside the chips and the calendar's first day.
- **Fetch.** `useProjectList(range, refreshKey, enabled)` calls `projects:list`; it refetches when the range changes, after a sync (`refreshKey`), on Try again, and on every return to the page. The last list stays on screen while the next loads.
- **Sort and search (renderer only, PD15).** Search keeps names containing the trimmed text, ignoring case (`matchesProjectSearch` in `src/shared/projects.ts`, so the CSV export uses the same rule). Every column sorts; the default is cost, highest first. Missing values sort last in both directions: rows with the value, then rows with usage but no value (cost not available, change hidden, none rated), then rows without usage. Ties go by name. The first click on a column sorts ascending (DataTable rule).
- **Cells.**
  - Project: the name, with a dashed **Unknown folder** or **Unused** badge (native `title` explains it).
  - Cost: `Money` (Estimated mark); a partial cost adds a **partial** tag whose tooltip names the unpriced or incomplete responses left out; a null cost shows "Not available" and the reason.
  - vs previous: `▲ 23%` / `▼ 12%` (whole percent, ink colour; `formatChange`) with the previous cost in the tooltip; hidden → "—" with the reason in the tooltip (`all_time`, `no_previous`, `partial`).
  - Tokens: abbreviated (full figure in `title`); "Not available · Missing token counts" when null with usage.
  - Last activity: relative time with the absolute time in `title`, shown even without usage in the range.
  - Avg rating: "4.2 / 5" with "3 of 5 sessions rated" in the tooltip; "—" with "None of the n sessions is rated".
  - No usage in the range: "—" with the screen-reader text "No usage in this period", never 0.
  - Tooltips use the shared `Tooltip` (focusable trigger), so the reasons are reachable by keyboard.
- **Opening a row.** Click or Enter opens the project's detail (by name, section 4a). **← Back to Projects** returns focus to the list `h1` with range, sort and search unchanged.
- **States.** Before consent: header only, nothing requested. No consent from main: info banner. Failure: error banner with Try again (data kept on a failed refresh). `hasSessions` false: "No sessions yet" with **Open Sources & sync**. No row with usage: info banner "No usage in this period." with **Widen to All history** (sets the shared range to All history), or "No usage recorded yet." when the range is already All history. Search with no match: "No project matches …" with **Clear search**.
- **Export CSV** (secondary button beside the period control, shown only when the filtered list has rows) exports the range and the current search (§3b).

## 4a. Detail UI

- **Route and state.** The detail is a sub-view of Projects (`openProject` in `useProjectsState`). The store also keeps the **detail tab** (`overview`, `breakdowns`, `sessions`, `tooling`), kept when opening another project and when leaving the page, as in Sessions (PD16). The sidebar item closes an open project.
- **Fetch.** `useProjectDetail(range, name, refreshKey)` calls `projects:detail` and refetches on a range change, after a sync, on Try again and on every return to the page. The last figures stay on screen while the next load; another project's figures are never shown (a late answer for the previous project is ignored).
- **Header.** **← Back to Projects**, the name as `h1` (focused on open), a meta line ("Unknown folder · First activity Oct 3, 2026 · Last activity Oct 30, 2026", absolute dates), the SyncButton and the shared `PeriodControl`.
- **KPI strip** (`KpiGrid columns={5}`): Cost (Estimated; footnote "▲ 23% vs previous period · was $10.03", or "Not compared." and the reason), Tokens (total, footnote split by kind), Sessions (footnote active days), Avg rating ("4.2 / 5", "3 of 5 sessions rated"; "None of the n sessions is rated" when none), Cache hit rate. A partial cost adds a line under the strip naming the responses left out ("Partial cost: … The real cost is higher.").
- **Tabs.**
  - **Overview:** *Cost per day* (hour, week by granularity): `StackedBarChart` by model, the three costliest models in their own colour and the rest folded into "Other models" (`modelSeries`, as Spend by model); each bar's tooltip and accessible name give the split; a table view carries every value. *Cost by model*: cost (with a **partial** tag), share, tokens, cache hit, cost per million tokens. *Efficiency*: avg cost per session, error rate, cost per active hour, cost per 100 lines changed (with "a rough signal, not a score"), active days, each with its rule and missing reason.
  - **Breakdowns:** *By task*, *By task type*, *By tag* (sessions, cost, tokens, avg rating). Notes: tasks add up to the project total; task types and tags can add up to more. **None** rows are shown last and cannot be opened (Sessions cannot filter on a missing value).
  - **Sessions:** *Most expensive sessions* (top 5) and *Sessions* (newest first, the first 10 with **Show all n sessions**). Title falls back to "Untitled session · date, time".
  - **Skills & subagents:** *Skills* (top 5 by uses, attributed cost or "Not available · No responses attributed"), read-only (PD8). *Subagents*: type ("Unknown type" when null) and runs.
- **To Sessions (PD9).** A task, task type or tag row (click or Enter) calls Shell's `openSessionsFiltered`, which closes the project and sets **every** Sessions filter: `projects: [name]`, the value in `tasks` / `taskTypes` / `tags`, the others empty, no model or rating filter, an empty search (sort kept), and `from`/`to` = the range's first and last local day in main's time zone (`rangeDays`; none for All history). Sessions filters by start date, so its counts can differ slightly at the range edges (the page says so). A project name over 200 characters cannot be used as a Sessions filter, so its rows do not open and a note says why. A top-session or session row calls `openSessionFromProject`, which closes the project and opens that session; its Back goes to the Sessions list.
- **States.** Loading ("Loading the project"); error with Try again (figures kept on a failed refresh); no consent (info banner). **`not_found`**: "This project no longer exists" / "It was renamed or deleted in Settings → Labels." with **Back to Projects**. **Unused** (OD28): "No sessions use this project yet" with how to use it. **No usage in the range**: "No usage in this period." with **Widen to All history** ("No usage recorded yet." for All history); no KPI or tabs.
- **Export CSV** (beside the period control, shown only when the project has usage in the range) exports one row per session (§3b). `not_found` reloads the detail, which then says the project no longer exists.

## 5. Notes

- The list reads only project names; no titles or conversation text.
- `projectHours` returns one row per project per active hour, because SQLite cannot convert to an IANA time zone. Watch it on very large histories.
- The detail returns no conversation text: titles and project, task, task type, tag, skill, model and agent type names only. Paths, branches, rating notes, file hashes, agent and tool ids never leave main; session ids appear only in `sessions` and `topSessions` (to open a session).
- Breakdown rows open Sessions filtered by start date (PD9), so the Sessions counts can differ slightly from the detail for sessions crossing the range boundary. Likewise, cost per active hour and per 100 lines use whole-session cost of sessions started in the range, so they can differ from the range cost (spec §7.3).
- Session sets are passed to SQL as one JSON parameter (`json_each(@ids)`, `repositories/ids.ts`), so there is no bound-variable limit.
- Performance (`tests/perf/project-detail.perf.ts`, 2 000 sessions, 80 000 responses, 30 000 calls): about 260 ms for All history and 100 ms for 30 days.

## 6. Source map

| File | Role |
|---|---|
| `src/shared/contract/projects.ts`, `projects.schema.ts` | Channel, request schema and result types. |
| `src/main/store/repositories/projects.ts` | `projectUsage`, `projectHours`, `projectRatings`, `projectLastActivity` (first and last), `projectCatalog`, `projectSessionKeys`, `projectSessionFacts`, `projectRollupRows` (all SQL). |
| `src/main/store/repositories/ids.ts` | `SESSION_IDS_IN`, `idsParam` (session id sets as one JSON parameter). |
| `src/main/store/repositories/api-messages.ts` (`responsesOfSessions`), `activity.ts` (`toolEventsOfSessions`, `subagentRunsOfSessions`, `toolErrorCounts` with session ids), `labels.ts` (`taskTypeNamesFor`, `tagNamesFor`) | Batched detail reads. |
| `src/analysis-engine/usage-rollup.ts` (`hourOf`), `skill-attribution.ts` | Rollup hour rule; skill attribution. |
| `src/main/store/repositories/sessions.ts` (`anySessions`), `session-list.ts` (`unlabelledCwds`) | Empty state and folder fallbacks. |
| `src/main/domains/projects/name.ts` | `projectName`, `UNKNOWN_PROJECT`. |
| `src/main/domains/projects/usage.ts` | `nameOf`, `foldByName`, `addNullable`, `emptyTotals`, `addUsage`, `usageByProject` (shared with the Overview), `costOf`, `changeOf`, `tokensOf`, `isPartial`, `projectIndex`, `noteProject`, `kindOf`. |
| `src/main/domains/projects/list.ts` | `parseProjectListRequest`, `listProjects`, `getProjectList`. |
| `src/main/domains/projects/detail.ts` | `parseProjectDetailRequest`, `projectDetail`, `getProjectDetail`, and the pure figures (`cacheHitRate`, `unitCost`, `breakdown`, `topSessions`). |
| `src/main/domains/dashboard/range.ts` | `resolveBounds`, `rangeInfo`, `previousPeriod`, `costReason`, buckets. |
| `src/main/domains/projects/csv.ts` | CSV columns, formats, quoting, injection guard, `listCsv`, `detailCsv` (pure). |
| `src/main/domains/projects/export.ts` | `parseProjectExportRequest`, `exportFileName`, `exportProjects` (consent, figures, dialog, write). |
| `src/main/ipc/projects.ts` | `registerProjectsHandlers` (list, detail, export). |
| `src/main/ipc/index.ts` | `showSaveDialog` (the injected save dialog). |
| `src/preload/index.ts`, `src/renderer/src/lib/ipc.ts` | `projects.list`, `projects.detail`, `projects.export`. |
| `src/renderer/src/features/projects/useProjectExport.ts` | Export call, toasts, failure state. |
| `src/shared/projects.ts` | `matchesProjectSearch` (search rule shared with the export). |
| `src/renderer/src/app/nav.ts`, `app/Shell.tsx`, `app/ranges.ts` (`selectionKey`) | Route, shared range and `PeriodControl`, `onRangeLoaded`, state owner. |
| `src/renderer/src/features/projects/useProjectsState.ts`, `useProjectList.ts` | Page state; fetch. |
| `src/renderer/src/features/projects/rows.ts` | `filterProjects`, `sortProjects`, `hasUsage`, `isPartial`. |
| `src/renderer/src/features/projects/Projects.tsx`, `ProjectList.tsx`, `cells.tsx` | Page, list table, cells shared with the detail. |
| `src/renderer/src/features/projects/useProjectDetail.ts` | Detail fetch. |
| `src/renderer/src/features/projects/detail/ProjectDetail.tsx`, `KpiStrip.tsx`, `OverviewTab.tsx`, `CostOverTime.tsx`, `BreakdownsTab.tsx`, `SessionsTab.tsx`, `ToolingTab.tsx`, `sessionRow.ts` | Detail page, KPI strip, tabs. |
| `src/renderer/src/features/projects/detail/sessionsFilter.ts`; `app/ranges.ts` (`rangeDays`), `lib/dates.ts` (`ymdInZone`); `app/Shell.tsx` (`openSessionsFiltered`, `openSessionFromProject`) | Navigation to Sessions (PD9). |
| `src/renderer/src/components/charts/StackedBarChart.tsx`, `modelSeries.ts`; `components/ui/KpiCard.tsx` (`KpiGrid columns`), `Figure.tsx` (`format="rating"`) | Stacked cost chart, model colours, five-up strip, rating format. |
| `src/renderer/src/components/ui/DataTable.tsx`, `Tooltip.tsx`, `Money.tsx`; `lib/format.ts` (`formatChange`, `formatRating`) | Row click and `canOpen`; tooltips; cost cell; formats. |

## 7. Tests

| File | Covers |
|---|---|
| `tests/backend/store/repositories/projects.test.ts` | Totals per label, NULL sums, unlabelled fallback rows, rename, distinct hours, per-session ratings, first and last activity, unused and null-folder flags, session keys, session facts, rollup rows. |
| `tests/backend/domains/projects/detail.test.ts` (+ `detail-fixture.ts`) | Consent and validation, `not_found` after rename and delete, case-insensitive match, folder and unused projects, headline equal to the list row for every range, tokens by kind, cache hit rate (null cases), average cost, error rate, per-hour and per-100-lines (started in range, `no_measure`), hourly / daily / weekly buckets in LA and Kolkata across DST, model split and effective $/M, task rows add up, multi-label rows exceed, None rows, range boundary, top 5, sessions list, skills (plugin merge, inherited skill from an out-of-range call, `no_responses`, top 5), subagents, privacy (`SECRET_`). |
| `tests/backend/store/repositories/activity.test.ts` | Batched readers (40 000 ids), `toolErrorCounts` with session ids. |
| `tests/perf/project-detail.perf.ts` | Detail timing on 2 000 sessions (perf config). |
| `tests/backend/domains/projects/list.test.ts` | Previous period per preset and custom, hidden-change reasons, partial and missing cost, dashes, kinds, case merge, active days across DST and in Kolkata, tokens, rating, equality with the Overview, sort, empty state, consent gate and validation. |
| `tests/backend/domains/dashboard/range.test.ts` | `previousPeriod` bounds. |
| `tests/backend/domains/dashboard/dashboard.test.ts` | Overview spend by project by label. |
| `tests/backend/ipc/register.test.ts`, `tests/shared/contract*.test.ts` | Registration, trust, reset guard, channel count, schema and type agreement. |
| `tests/frontend/features/projects/Projects.test.tsx` | Fetch and range, consent gate, default and every-column sort, search, badges, dashes, partial and missing cost, change and reasons, rating, empty states, errors, refetch after sync, open and Back. |
| `tests/frontend/features/projects/rows.test.tsx`, `tests/frontend/lib/format.test.tsx` | Search rule, sort tiers, `formatChange`, `formatRating`. |
| `tests/frontend/components/ui/DataTable.test.tsx`, `Tooltip.test.tsx` | Row click, nested controls, Enter on the row only, `canOpen`; tooltip semantics. |
| `tests/frontend/app/Shell.test.tsx` | Sidebar item, shared range, state kept across pages, a breakdown row opens Sessions with its chips, a session row opens the session. |
| `tests/frontend/features/projects/ProjectDetail.test.tsx` | Request and focus, meta line, KPI cards and footnotes, hidden change reasons, partial and missing cost reasons, not found, unused, no usage and Widen, loading, errors, consent, refetch, late answers, tabs (keys, kept after Back), chart legend and split, Other models fold, model table, efficiency reasons, multi-label notes, None rows not openable, breakdown filters (task, type, tag, 30 days, All history, custom), long names, session rows, Show all, skills read-only, subagents. |
| `tests/frontend/components/charts/StackedBarChart.test.tsx`, `tests/frontend/app/rangeDays.test.tsx`, `tests/frontend/components/ui/Figure.test.tsx`, `KpiCard.test.tsx` | Chart marks, tooltip, keyboard, legend, table; days in main's zone; rating format; five-up grid. |
| `tests/e2e/projects/projects-detail.spec.ts` | Real history: set a task, open the project, every tab, None not openable, task → Sessions with Project, Task and Date chips and one session, sort and search kept after Sessions and after Back, a session row opens it, no console errors, no `SECRET_`. |
| `tests/e2e/accessibility/keyboard.spec.ts` | Keyboard only: open a project, reach and switch tabs (Arrow, Home, End), open a session with Enter. |
| `tests/backend/domains/projects/csv.test.ts` | Header order, quoting round trip, injection guard (numbers unguarded), empty not 0, every `cost_status`, USD, ISO dates, integer tokens, search, numbers equal the list and the detail on stored sessions, privacy (`SECRET_`). |
| `tests/backend/domains/projects/export.test.ts` | Saved (file equals the CSV, default name), cancelled, `not_found` without dialog, consent first, invalid input, write failure, custom range clamp, file names per range and time zone, safe names. |
| `tests/frontend/features/projects/ProjectExport.test.tsx` | List and detail Export requests, saved and cancelled toasts, inline error, consent, busy state, hidden when nothing to export, `not_found` reloads to the not-found state. |
| `tests/e2e/projects/projects-export.spec.ts` | Real history with a stubbed save dialog: list export respects the search, detail export has one row per session, cancel writes nothing, no `SECRET_`, no console errors. |
| `tests/e2e/projects/projects-list.spec.ts` | Rows from real history, cost equals Overview's Spend by project, empty range and Widen, search, open and Back, keyboard Enter, no console errors, no `SECRET_`. |
