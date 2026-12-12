# Phase 6 plan: Docs close-out

Scope: docs only. No source or test changes (one comment-only exception is offered in OQ2 for the orchestrator to decide). Inputs: `Projects_Plan.md` §3 Phase 6, PD1–PD16, PROGRESS.md OD1–OD46 and OI1–OI4, the five phase plans, `git diff 502b852..HEAD`.

Spot-checked against the code before planning (graphify, then the named lines): `MAX_FILTER_NAME = 200` (`detail/sessionsFilter.ts:15`), `FIRST_ROWS = 10` (`detail/SessionsTab.tsx:9`), `KpiGrid columns={5}` (`detail/KpiStrip.tsx:32`), `TOP = 5` (`domains/projects/detail.ts:74`), `TOP_PROJECTS = 8` (`domains/dashboard/dashboard.ts:29`), `registerProjectsHandlers` with `{ db: true }` on all three channels (`ipc/projects.ts`), `showSaveDialog` in `ipc/index.ts` (Downloads, CSV filter). Projects shows no "prices changed" (`costsStale`) banner; Overview does.

**Not in this phase:** deleting or archiving `Projects_Plan.md` and `docs/features/projects-build/`. The orchestrator does that after the final review (step 13).

## 1. `docs/features/Projects_Spec.md`

Keep the spec's short style. Change only what a decision changed.

| Where | Edit |
|---|---|
| Line 3 (intro) | Replace "There is no implementation document yet; when one exists it wins where the two differ." with "How it is built: [Projects_Implementation.md](Projects_Implementation.md), which wins where the two differ." |
| Line 5 (Status) | "Status: **Implemented**, 2026-12-12. Agreed through a design interview on 2026-12-07; sections 2, 3, 5.2, 7.2, 8, 9 and 11 updated during the build (2026-12-12)." |
| §2 Range (line 20) | "**Range:** the date range chosen on the page. It is the Overview's range: the same presets (Today, 7 days, 30 days, All history, Custom) and default, and changing it on either page changes both (PD2). It applies to both the list and the detail." |
| §3.2 (line 28) | "The session title (the user's, else Claude Code's own title, as in Sessions) …" (code falls back to the `ai-title`; Sessions_Spec §5 already allows it). |
| §4 (line 48) | "A project with no usage in the range shows dashes, never zeros. Its last activity is still shown." (OD3) |
| §5.2 item 1 (line 62) | "**Cost over time:** buckets in the user's local time zone, as on the Overview: hourly for Today and a one-day custom range, daily up to 120 days, weekly beyond (PD3). Bars are split by model, with the split in the tooltip." (drops "Only a custom range under two days uses hourly buckets", which was wrong for Today.) |
| §5.2 item 3 | "… with a **None** row for sessions without a task, when there are any (OD25) …" |
| §5.2 item 4 | "… each with a **None** row when some sessions have no value …" |
| §5.2 item 5 | "… each opening the session. That session's Back returns to the Sessions list, not to the project (OD38)." |
| §5.2 item 6 | append "Skills are shown only: a skill row does not open anything (PD8)." |
| §5.2 item 8 | "**Sessions:** the project's sessions with usage in the range, newest first, each opening the session." |
| §5.2 last paragraph (line 71) | Replace with: "Clicking a row in the task, task type or tag tables opens the Sessions list filtered to that project, that value and the range's days, using the existing Sessions filters. Other Sessions filters and the search are cleared (OD31). No new filter logic is added, so **None** rows cannot be opened (PD9). Sessions filters by start date, so its counts can differ slightly for sessions that cross the range boundary." |
| §7.2 bullets (lines 97–98) | "Not shown when the previous period has no cost, or when the range is All history (there is no earlier period)." / "Not shown when either figure is partial, or the current cost is not available, to avoid a misleading comparison. The tooltip says why." (OD7; "All time" → "All history", the UI label.) |
| §8 line 114 | "The exact columns are fixed in [Projects_Implementation.md](Projects_Implementation.md) section 3b." |
| §8 line 117 | "**Detail export:** one row per session of the project with usage in the selected range, with its in-range figures." |
| §8 line 120 | Depends on OQ1. Recommended text: "The list file carries the metrics of section 4. The detail file carries each session's cost, tokens (total and by kind), rating and title with the project, task, task type and tag names. Project-level ratios of section 5.1 (error rate, cache hit rate, cost per active hour and per 100 lines) are on the page only." |
| §8 line 122 | "The export respects the current range and search. The list file is ordered by cost, highest first, whatever the on-screen sort (OD43)." |
| §9 line 130 | "**Sessions, but none in the range:** a message says so and offers to widen the range, on the list and on a project's detail (OD37)." |
| §9 new bullet after line 128 | "An **Unused** project opens to a detail that says no session uses it yet, with no figures (OD28)." |

Remove the PD/OD tags in parentheses above from the final spec text if OQ3 goes "strip"; keep them if it goes "index". (Recommendation: strip them from the spec. The spec states intent and should not depend on build ids.)

### §11 Acceptance: new table

Replace the table with the house format (as in Retention_Spec §8):

> Status: **Met** or **Partial**. Evidence names tests as of the Phase 5 run (1359 unit tests and the projects e2e specs passing; `npm run test` exits 1 only for the existing Recovery test issue, see OI3).

| Criterion | Status | Evidence |
|---|---|---|
| A Projects item in the sidebar opens a list with the columns in section 4, sorted by cost (highest first), with name search. | Met | `Shell.test.tsx` "opens Projects with the shared period control and its list"; `Projects.test.tsx` "sorts by cost, highest first, by default", "searches by name ignoring case, and says when nothing matches"; `list.test.ts` "sorts cost highest first, then null cost, then no usage, then name"; `projects-list.spec.ts` "Projects list: rows, cost equals the Overview, empty range, search, open and back". |
| A project's cost, tokens and sessions on the list equal the Overview's figures for the same range. | **Partial** (see OQ1, issue A) | Cost: `list.test.ts` "list cost equals Overview byProject, and sessions add up to the headline" (7d, 30d, all, custom); `dashboard.test.ts` "groups by Project label: two folders with one label are one row", "shows a renamed project under its new name"; `projects-list.spec.ts` (cost equals Spend by project). Sessions: the same unit test, against the Overview headline. Tokens: **no test**. Detail headline equals the list row: `detail.test.ts` "headline equals the list row" › "matches for today / 7d / 30d / all / custom". |
| Unused and Unknown projects appear and are labelled. A project with no usage in the range shows dashes, not zeros. | Met | `list.test.ts` "rows without usage and kinds (PD6)" (5 tests); `Projects.test.tsx` "labels Unknown and Unused projects", "shows dashes, never zeros, for a project with no usage, and its last activity"; `csv.test.ts` "leaves unknown values empty, never 0". |
| Clicking a project opens the detail with the headline metrics and sections in section 5. Back returns to the list with range, sort and search unchanged. | Met | `ProjectDetail.test.tsx` "shows five KPI cards with their footnotes", "has four tabs that switch with clicks and arrow keys, and keeps the tab after Back", "Overview: the cost chart with a legend, the model table and the efficiency figures", "lists skills read-only, …"; `detail.test.ts` "headline figures", "cost by model", "sessions and top sessions", "skills and subagents (PD13)"; `Projects.test.tsx` "opens a project by click or Enter, and Back keeps sort and search"; `Shell.test.tsx` "shares the range between Overview and Projects", "keeps the Projects sort and search across pages, …"; `projects-detail.spec.ts`; `keyboard.spec.ts` "keyboard walk: open a project, switch its tabs and open a session". |
| The task table adds up to the project total. The task type and tag tables carry the multi-label note and a None row. | Met | `detail.test.ts` "task rows add up to the project total, with a None row last", "task type and tag rows count a session in each value, so they can exceed the total", "has no None row when every session has a value"; `ProjectDetail.test.tsx` "carries the add-up note on tasks and the multi-label note on task types and tags", "shows the None row last and it cannot be opened". |
| Clicking a row in the breakdown tables opens the Sessions list filtered to that project and value. | Met (None rows excepted, §5.2) | `ProjectDetail.test.tsx` "opens Sessions filtered to the project, the task and the period days", "maps task type and tag rows to their filters, by Enter too", "sends no dates for All history and the custom days for a custom range", "cannot open rows of a project whose name is too long for the Sessions filter"; `Shell.test.tsx` "opens Sessions filtered from a project breakdown, and a session from the project"; `projects-detail.spec.ts` (Project, Task and Date chips, one session). |
| Cache hit rate, change versus the previous period, and cost per active hour and per 100 lines follow section 7, including the cases where they are hidden or empty. | Met | `list.test.ts` "previous period" (5 tests), "hidden change (PD4)" (5 tests); `range.test.ts` (`previousPeriod` bounds); `detail.test.ts` "cache hit rate is read ÷ (input + read + write), null when tokens are null or sum to 0", "uses sessions started in the range with their whole cost; leaves out missing measures", "is empty with no_measure when the measure sums to 0 or no session has it", "gives cost, share, tokens, hit rate and effective $/M per model"; `Projects.test.tsx` "shows the change with an arrow and the previous cost, or why it is hidden"; `ProjectDetail.test.tsx` "says why the change is hidden", "Overview: missing efficiency figures say why". |
| A partial or missing cost shows its reason and is never a silent 0, on the page and in the CSV. | Met | `list.test.ts` "cost reliability (PD5)" (4 tests); `Projects.test.tsx` "marks a partial cost with its reason, and shows a missing cost with its reason"; `ProjectDetail.test.tsx` "names the responses left out of a partial cost", "shows Not available and the reason for a missing cost, never $0"; `csv.test.ts` "names every cost status", "leaves unknown values empty, never 0", "leaves unknown session values empty". |
| The list and the detail export a CSV that follows section 8 and contains no conversation text. | Met if OQ1's §8 wording is accepted, else **Partial** (issue B) | `csv.test.ts` "file format" (4 tests), "values" (4 tests), "writes the same numbers as the list and the detail", "respects the search on stored projects", "contains no conversation or path text, only titles and label names"; `export.test.ts` "writes the list CSV to the chosen path and reports it", "writes the detail CSV with the project in the default name", "writes nothing when the dialog is cancelled", "answers not_found without opening the dialog"; `ProjectExport.test.tsx` "exports the list for the range and the search, then confirms the file", "exports the project for the range and confirms the file"; `projects-export.spec.ts` "Projects export: list with search, a project, and cancel". |
| The page refreshes after a sync. A project deleted in Labels while open shows "This project no longer exists". Empty states follow section 9. | Met | `Projects.test.tsx` "refetches after a sync and keeps the rows while loading", "points to Sources & sync when there are no sessions at all", "offers to widen the range when no project has usage in it", "has no widen button when the range is already All history"; `ProjectDetail.test.tsx` "refetches after a sync and when the range changes", "shows \"This project no longer exists\" with a way back to the list", "shows an unused project as kept in Labels, with no figures", "offers to widen when the project has no usage in the period"; `detail.test.ts` "is not_found after a rename; the new name has the same figures", "is not_found after a delete (sessions moved to another project)"; `projects-list.spec.ts` (empty range and Widen). The rename-in-Labels round trip is covered in two halves (backend `not_found`, renderer state); there is no single e2e for it (a manual check is in the plan's §5). |

Add a short **Findings (not fixed)** list under the table:
- Tokens on the list are not compared with the Overview in any test (issue A). If OQ1(a) is taken, delete this line.
- (If OQ1 keeps §8 unchanged) the detail CSV has no project-level ratios (issue B).

## 2. `docs/features/Projects_Implementation.md`

Most of it is already written from the code. Finish it in the house layout (Retention / Database_Deletion): keep §1–§7 and their anchors (`#6-source-map` is linked from line 3), and append §8–§11.

| Where | Edit |
|---|---|
| Line 3 | "Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#6-source-map). [Projects_Spec.md](Projects_Spec.md) states intent; where the code differs, the code is described. Behaviour not found in code is listed under [Not implemented / non-behaviours](#9-not-implemented--non-behaviours)." (drops the link to `Projects_Plan.md`, which will be deleted). |
| Line 5 | "Status: **Built**, 2026-12-12 (list, detail, CSV export)." |
| PD/OD ids (lines 29, 61, 68, 70, 72, 73, 79, 115, 148, 150, 166, 174, 175, 176, 184, 216) | Per OQ3. Recommended: keep the ids and make each resolve through the new §11 Decision index. |
| §2 `projects:export` | Add: "Logs only `{ kind, status }`; no name, path or figure." (OD45, verify in `export.ts`/`ipc/projects.ts` while editing.) |
| §5 Notes, new bullets | (a) "Error rate uses the Overview rule, so a rejected call stored with `is_error = 1` counts as an error; the Sessions Calls view counts it as rejected." (already in §3a; one line here is enough, or skip.) (b) "Opening a session from the detail closes the project, so the session's Back goes to the Sessions list (Sessions owns its Back; returning to the project would need new navigation state)." (c) "Change arrows are ink colour, not red or green (green, amber and red are kept for health and status; `conventions.md` §9 notes the exception)." (d) "The Overview's headline Projects count now counts Unknown and unpriced-only projects, so it equals the list's rows with usage (see Usage_Rollup_Implementation §5)." |
| §6 Source map, rows to add | `src/main/domains/dashboard/dashboard.ts` (`parseDashboardRequest`, Overview `byProject` via `usageByProject`), `dashboard/time.ts` (`localYmd`, `ymdKey`, `defaultTimeZone`); `src/shared/contract/index.ts` (spreads `projectsChannels`); `src/renderer/src/components/ui/CertaintyMark.tsx` (uses the extracted `Tooltip`); `src/renderer/src/features/dashboard/useDashboard.ts` (`onRangeLoaded`, `selectionKey` from `app/ranges.ts`), `sections/SpendByProject.tsx`, `sections/SpendByModel.tsx` (now uses `components/charts/modelSeries.ts`), `sections/plural.ts`; `.claude/skills/frontend-design/references/components.md` (DataTable row click, Tooltip, Money, StackedBarChart) and `conventions.md` §9 (arrow exception). Remove nothing. |
| §7 Tests, rows to add | `tests/frontend/helpers/test-api.ts` (`projects` stub and factories); `tests/shared/contract-schemas.test.ts` (projects request schemas) if not covered by the existing `contract*` row; `tests/backend/analysis-engine/usage-rollup.test.ts` (`hourOf`); `tests/frontend/features/dashboard/Dashboard.test.tsx` (range reporting). |
| New §8 Interactions with other features | Overview: one shared range and `PeriodControl`; Spend by project and the list share `usageByProject`; Overview headline project count. Sessions: breakdown rows set every Sessions filter (start-date rule); session rows open a session; `projectName` lives in `domains/projects/name.ts` and Sessions imports it; title rule is Sessions'. Settings → Labels: rename or delete gives `not_found`; a kept label with no sessions is Unused. Sync: refetch on `refreshKey`. Consent: `no_consent` before parsing; nothing is requested before consent. Retention and Delete database: figures come only from stored sessions; all three channels are `{ db: true }`. Pricing: Recalculate changes the figures on the next fetch; no stale-prices banner on this page. |
| New §9 Not implemented / non-behaviours | Skill rows do not open anything; Sessions has no skill filter. None rows and rows of a project name over 200 characters do not open Sessions. No way back from a session to the project. The list export ignores the on-screen sort. The detail CSV has no project-level ratios. The detail sessions table shows 10 then all, no paging. No stale-prices (`costsStale`) banner. Skill attribution is computed per request, not cached. A project is matched by name only, so a rename is `not_found`, not followed. Spec §10 items (budgets, sparkline, forecast, managing projects here, folder merge, cost per commit) are not built. |
| New §10 Rules for changing the feature | 1. Keep `usageByProject` the only per-project rollup fold, shared with the Overview; `list.test.ts` "equals the Overview" guards it. 2. All SQL in `store/repositories/` (`projects.ts`, `ids.ts`, batched readers); domains are logic only. 3. Main computes every figure; the renderer only sorts, searches and formats. 4. One search rule, `matchesProjectSearch` in `src/shared/projects.ts`, for the list and the export. 5. CSV columns are a contract: changing one updates §3b, the header tests in `csv.test.ts`, and spec §8 if a rule changes. 6. No conversation text: keep the `SECRET_` checks in `detail.test.ts`, `csv.test.ts` and the e2e specs passing. 7. Unknown is null, never 0, through to the CSV. 8. Every database read in `projects:export` stays before the first `await` (reset guard). 9. Update this doc and the spec in the same change; run `graphify update .` after code changes. |
| New §11 Decision index (per OQ3) | One line each for PD1–PD16 and the ODs that code, tests or this doc cite (OD5, OD6, OD14, OD25, OD28, OD31, OD36), stated as the rule that holds now (e.g. "PD8: skills are shown only; no skill filter in Sessions."). Lead-in: "Code comments and test names cite these ids from the build plan, which is no longer kept." |

## 3. Architecture, directory structure, README

### `docs/architecture/Architecture.md`

| Where | Edit |
|---|---|
| "What the app does" item 4 (line 15) | "Shows the results in an Overview dashboard, a Projects page (cost and activity per project, with CSV export) and a Sessions list with per-session detail. …" |
| Mermaid "The parts" (lines 40–79) | Add `PROJ[domains/projects/<br/>per-project figures, CSV]`, `IPC --> PROJ`, `PROJ -->|read only| DB`, and `PROJ -->|writes a CSV the user chose| CSV[(CSV file)]`. |
| Folder map (lines 99–126) | domains: add `projects/         Projects list, detail and CSV export (read-only figures; reuses dashboard/range.ts)`; repositories list: add `ids, projects`; features: add `projects/ (list, detail/)`. |
| Consent states bullet (line 185) | Add `projects:*` to the gated list. |
| §8 Reading the dashboard (line 216) | Append: "The Projects page sends the same selection to `projects:list` and `projects:detail`; the range, bucket, previous-period and cost-reason helpers live in `src/main/domains/dashboard/range.ts` and are shared." |
| IPC table (lines 224–237) | New row after Sessions: `Projects | projects:list, projects:detail, projects:export`. |
| Safety rules (line 263) | Extend: "The window never supplies a path that main reads or writes. Folder choice (`sources:browse`), the CSV save location (`projects:export`, main's save dialog) and "reveal logs" run in main." Add after it: "`projects:export` is the only place the app writes a file outside its data folder: main writes the CSV to the path the user picked in the save dialog. The dialog is injected into the domain (`ProjectExportDeps`), like the Sources folder dialog, and the export logs only its kind and status." |
| "Where to put new code" (line 301) | "A read-only query for a screen | `main/domains/sessions/`, `main/domains/dashboard/` or `main/domains/projects/` …" |
| Walkthrough tail (line 349) | Add: "The Projects page follows it too: `useProjectList` / `useProjectDetail` call `projects:list` / `projects:detail` (`main/ipc/projects.ts` → `main/domains/projects/`), reading `usage_rollup`, `sessions` and the label tables on the read-only connection." |

### `docs/architecture/Directory_Structure.md`

| Where | Edit |
|---|---|
| `domains/` block (lines 47–56) | Add `projects/          Projects list, detail and CSV export (read-only)` in alphabetical order. Mention `dashboard/` holds `range.ts` shared with sessions and projects. |
| `repositories/` line (line 64) | Add `projects, ids` to the examples. |
| `src/shared/` (lines 88–91) | Add `projects` to the domain-constants list ("… labels, projects (search rule), sessions …"). |
| `features/` (line 99) | "dashboard/, projects/ (detail/), sessions/ (detail/, bulk/), …" |
| `components/` (line 101) | "Reusable pieces: ui/ (incl. DataTable, Tooltip, Money), charts/ (incl. StackedBarChart, modelSeries), layout/". |
| Known gaps (line 178) | "`domains/sessions` and `domains/projects` import helpers from `domains/dashboard` (`range.ts`, `time.ts`, `parseDashboardRequest`) (finding 4)." |
| "Last updated" (line 5) | Add "and the Projects feature (2026-12-12)". |

### `docs/README.md`

Line 41 → `| Projects | [Projects_Spec.md](features/Projects_Spec.md) | [Projects_Implementation.md](features/Projects_Implementation.md) |`. No plan link (the plan will be deleted; see OQ4).

### Small extra

`docs/features/Usage_Rollup_Implementation.md` line 72: "Since the switch from folder to label (Projects Phase 1):" → "Since the switch from folder to label (the Projects feature):" so it does not refer to a build phase.

## 4. Steps

- [x] 1. Re-run the tests cited as evidence to confirm their names and status: `npx vitest run tests/backend/domains/projects tests/backend/domains/dashboard tests/frontend/features/projects tests/frontend/app/Shell.test.tsx tests/frontend/components/ui/DataTable.test.tsx` (projects e2e passed in Phase 5; no rerun unless the orchestrator asks). Fix any test name in §11 that does not match exactly.
- [x] 2. Apply the orchestrator's answers to OQ1–OQ4 to the edits above.
- [x] 3. Edit `Projects_Spec.md`: intro, status, §2, §3.2, §4, §5.2 (items 1, 3–6, 8, last paragraph), §7.2, §8, §9.
- [x] 4. Replace spec §11 with the Status/Evidence table and Findings.
- [x] 5. Edit `Projects_Implementation.md`: scope and status lines, §2 export log note (check the code first), §5 Notes, §6 Source map and §7 Tests additions.
- [x] 6. Append implementation §8 Interactions, §9 Not implemented, §10 Rules, §11 Decision index (or strip ids, per OQ3).
- [x] 7. Edit `Architecture.md` (8 places in §3).
- [x] 8. Edit `Directory_Structure.md` (7 places).
- [x] 9. Edit `docs/README.md` Projects row; edit `Usage_Rollup_Implementation.md` line 72.
- [x] 10. Check: `grep -rn "Projects_Plan\|projects-build" docs .claude src tests` lists only the files the orchestrator will delete (plus `src/shared/projects.ts` if OQ2 leaves it); every relative link in the edited docs resolves (`ls` each target).
- [x] 11. Re-read the spec once as a reader: concise, no build vocabulary unless OQ3 keeps the ids.
- [x] 12. `graphify update .` (docs only; keeps the doc nodes current). Do not commit.
- [ ] 13. **Orchestrator, after the final review:** delete `docs/features/Projects_Plan.md` and `docs/features/projects-build/` (PROGRESS.md is reported to the user first), then rerun the step 10 grep.

## 5. Open questions (with recommendations)

- **OQ1 (issue A, criterion 2: tokens).** The Overview has no per-project tokens or sessions, only per-project cost (top 8 plus Other). Equality holds by construction (`usageByProject`), and sessions are tested against the Overview headline, but no test compares tokens. **Recommend:** (a) add one assertion to `list.test.ts` "equals the Overview" that the list's token sum equals the Overview's `tokenMix` sum when every kind is known (a test change, so the orchestrator decides), and (b) reword the criterion to what the Overview can show: "A project's cost on the list equals the Overview's Spend by project for the same range, and the list's sessions and tokens add up to the Overview's totals." Then mark it Met. Without (a), mark it Partial.
- **OQ1b (issue B, criterion 9: CSV contents).** Spec §8 says the export "includes the key metrics of sections 4 and 5.1". The detail file is per session (OD41), so the project ratios of §5.1 (error rate, cache hit rate, cost per active hour and per 100 lines) are not exported. Cache hit rate can be recomputed from the token-kind columns. **Recommend:** accept and change §8 as in §1 above, then mark it Met. Alternative: add a project summary file or rows (code change, out of scope).
- **OQ2 (`src/shared/projects.ts:1`)**: the comment names `Projects_Plan PD14`, a file that will be deleted. **Recommend:** a comment-only edit to "(Projects_Implementation, PD14)" in this phase, or let the orchestrator do it with the deletion in step 13.
- **OQ3 (PD/OD ids).** About 40 comments and test names in `src/` and `tests/` cite PD/OD ids (e.g. `detail.test.ts` "not_found (PD7)", `contract/projects.ts` "PD11"), and the implementation doc cites 18. Once the plan and ledger are gone, these do not resolve. **Recommend:** keep the ids and add the §11 Decision index to the implementation doc (no code churn). Strip them from the spec.
- **OQ4 (README row).** The Phase 6 checklist says "spec, plan and implementation". **Recommend:** spec and implementation only, because the plan is deleted after the final review.
- **Out of scope, noted only:** `docs/README.md` lists `architecture/Technical_Architecture.md`, which does not exist. `Architecture.md` has an empty "### 6. Reading the dashboard" heading that duplicates §8, and its line 349 says `main/sessions/queries.ts` (it is `main/domains/sessions/queries.ts`). Fix them here only if the orchestrator wants: each is a one-line edit.
