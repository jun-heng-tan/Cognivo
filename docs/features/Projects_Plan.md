# Projects: implementation plan

Intent: how to build [Projects_Spec.md](Projects_Spec.md) in phases. The spec decides behaviour. This plan decides order and structure until a `Projects_Implementation.md` exists. UI reference: `prototype/projects_page.html`, which has a table list and a tabbed detail (Overview / Breakdowns / Sessions / Skills & subagents). Where the prototype and the decisions below differ, the decisions win.

Status: **Draft**, 2026-12-12.

## 0. Context

The Projects page answers one question: "where did the money and time go on a project, and was it worth it?" It is read-only and adds no stored data and no migration. Everything comes from `usage_rollup`, `sessions`, `session_metrics`, the label tables, `tool_events`, `api_messages` and `subagent_runs`.

Exploration found these gaps:

- Overview's "Spend by project" groups by **folder name** (`projectName(cwd)`, `src/main/domains/dashboard/dashboard.ts:215`). Sessions groups by the **Project label**.
- Sessions has no skill filter.
- Nothing in the app exports CSV or opens a save dialog.
- Nothing computes a previous-period figure.
- `DataTable` opens rows on Enter only. `BarChart` cannot stack.

## 1. Decisions

| # | Decision | Effect on the spec |
|---|---|---|
| PD1 | **A project is the Project label** (`projects.name` via `session_labels.project_id`). Overview's "Spend by project" switches to labels too, and both pages use one repo query, so they match by construction. | Meets spec §4 ("equals Overview"). Overview changes: a renamed project now shows under its new name. |
| PD2 | **The range is shared with Overview.** Projects uses Shell's `range` state and the **same `PeriodControl`** (Today / 7 days / 30 days / All history / Custom…), not the prototype's `<select>`. Changing it on either page changes both. | Spec §2 holds. The prototype's 7/30/90/All dropdown is replaced. |
| PD3 | **Bucket size follows Overview's `resolveBounds`**: hourly for Today and for a custom range of one day, daily up to 120 days, weekly beyond that. | Spec §5.2.1 says "daily, as on the Overview". Update it to "as on the Overview (hourly, daily or weekly)". |
| PD4 | **Previous period:** `[lo − (hi − lo), lo)` in UTC milliseconds, read from the same rollup. There is none for All history. The change is hidden when previous cost is null or 0, or when either period has `unpriced` or `incomplete` messages. The reason is a code (`all_time`, `no_previous`, `partial`) that the renderer turns into tooltip text. | Spec §7.2. |
| PD5 | **Cost reliability** uses the existing `costReason({n, cost, unpriced, incomplete})`. A project's cost is `{microUsd \| null, reason?, unpricedCount, incompleteCount}`. Partial means a value plus non-zero counts, shown with a "partial" mark and the reason. It is never a silent 0. | Spec §6.1. |
| PD6 | **Unused** is a project row with no sessions (kept in Labels). **Unknown** is a project named `projectName(null)` (`'Unknown'`) that has at least one session with a null `cwd`. Both appear as rows with a badge. A project with no usage in the range shows dashes. | Spec §2, §4. |
| PD7 | **The open project is identified by name**, compared without case. A rename or delete in Labels then shows "This project no longer exists" (`not_found`). | Spec §9. |
| PD8 | **Skills are display-only in v1.** Skill rows are not clickable and no skill filter is added to Sessions. | Update spec §5.2's last paragraph and §11. |
| PD9 | **Breakdown rows open Sessions** through a Shell callback: `sessions.update({ projects:[p], tasks/taskTypes/tags:[v], from, to })`, `closeSession()`, `navigate('sessions')`. `from` and `to` are the range's resolved local days (none for All history). **None rows are not clickable**, because Sessions cannot filter on "no value" and no new filter logic is allowed. A top session or session row opens it with `sessions.openSession(id)`. | Spec §5.2. Sessions filters by start date, so its counts can differ slightly for sessions that cross the range boundary. Add a note to the implementation doc. |
| PD10 | **Breakdown, top-session and session figures** use the session's rollup cost and tokens **within the range**, so task rows add up to the project total. Task type and tag rows count a session in each label it has. | Spec §5.2.3–4. |
| PD11 | **Error rate** is errored ÷ total tool calls with a known outcome in the range, as on the Overview KPI (`toolErrorCounts`), limited to the project. | Spec §5.1 does not define it; record the definition in the implementation doc. |
| PD12 | **Cost per active hour and per 100 lines** count sessions **started** in the range. They sum `session_metrics.cost_micro_usd` and the measure over sessions where both are non-null. Empty when the measure sums to 0 or no session has it. | Spec §7.3. |
| PD13 | **Skill rows** come from `attributeSkills` (`src/analysis-engine/skill-attribution.ts`) run on read for each in-range session of the project, using only responses in the range, then grouped: uses = calls (`tool_events.skill_name` merged through `matchCalledSkills`), attributed cost from `costFigure`. Nothing is cached. | Spec §5.2.6. A performance risk (see §4). |
| PD14 | **CSV export runs in main.** Channel `projects:export` builds the rows from the database, opens `dialog.showSaveDialog` (injected like `showFolderDialog`, `src/main/ipc/index.ts:134`) and writes with `fs.writeFile`. It returns `saved {path} \| cancelled \| no_consent \| not_found`. Text cells starting with `= + - @` get a leading `'` (CSV injection). Search is applied in main with the same rule as the renderer. | Spec §8. Columns are fixed in `Projects_Implementation.md`. |
| PD15 | **Main computes every figure. The renderer sorts and searches** the list it receives (a few dozen rows) and only formats. | frontend-design §2. |
| PD16 | **Page state** lives in `useProjectsState` owned by Shell (sort, search, open project, detail tab), in memory, like `useSessionsState`. So Back, and leaving and returning to the page, keep range, sort and search. | Spec §1. |

## 2. Architecture

### 2.1 Shared contract: `src/shared/contract/projects.ts` + `projects.schema.ts`

- `projectsChannels = { projectsList: 'projects:list', projectsDetail: 'projects:detail', projectsExport: 'projects:export' }`, spread into `IPC_CHANNELS` and `Api` in `contract/index.ts`.
- Inputs:
  - `projects:list`: `{ selection: DashboardSelection }`
  - `projects:detail`: `{ selection, project: string }`
  - `projects:export`: `{ kind: 'list', selection, search } | { kind: 'detail', selection, project }`
  - All reuse the selection schema from `dashboard.schema.ts`.
- Results:
  - `ProjectListPage { range: DashboardRangeInfo, hasSessions, rows: ProjectRow[] }`
  - `ProjectRow { name, kind: 'normal'|'unknown'|'unused', cost: ProjectCost, change: { value: number|null, previousMicroUsd, reason? }, tokens, sessions, activeDays, lastActivity, rating: { avg, rated, of } }`. Each field is `null` when the project has no usage in the range.
  - `ProjectDetail { name, kind, range, headline, costSeries: { buckets, models }, byModel, byTask, byTaskType, byTag, topSessions, skills, subagents, sessions }`
  - Errors are `{ ok:false, error:'no_consent' | 'not_found' }`.

### 2.2 Backend

| Module | Responsibility | Phase |
|---|---|---|
| `src/main/store/repositories/projects.ts` (new; all SQL lives here, per memory rule) | Per-project rollup totals for `{lo,hi}` (join `session_labels` → `projects`). Distinct hours per project (for active days). Last activity per project. Rating stats. All project names with session counts. Null-`cwd` presence. Per-session rollup in range for one project (with task, task types, tags, rating, title). Per-bucket × model cost for one project. Model usage for one project. Tool error counts for one project. Started-in-range sessions with cost, API ms and lines. Subagent type counts. | 1, 3 |
| `src/main/store/repositories/rollups.ts` | Replace `costByCwd` / `rollupCwds` in Overview with the shared per-project query (PD1). | 1 |
| `src/main/domains/projects/list.ts` | `getProjectList(input, readDb, settings, {now, timeZone})`. Checks consent, parses, resolves bounds (reusing `parseDashboardRequest`, `resolveBounds`, `time.ts`), then computes the previous period, active days (`localYmd`) and the unknown/unused kinds. | 1 |
| `src/main/domains/projects/detail.ts` | `getProjectDetail`: headline (PD11, PD12, cache hit rate = cr ÷ (in + cr + cw)), series via `buildBuckets`/`bucketKeys`, by-model with per-model hit rate and effective $/M tokens, breakdowns (PD10), top 5, skills (PD13), subagents, sessions. | 3 |
| `src/main/domains/projects/csv.ts` + `export.ts` | Pure CSV builder (fixed columns, ISO dates, integer tokens, empty for unknown, `cost_status`, injection guard). The export function calls list/detail, then the injected save dialog. | 5 |
| `src/main/domains/dashboard/dashboard.ts` | Export the helpers Projects reuses (`resolveBounds`, `buildBuckets`, `bucketKeys`, `costReason`), or move them to `dashboard/range.ts`. Spend by project uses labels. | 1 |
| `src/main/ipc/projects.ts` | `registerProjectsHandlers(handle, { readDb, settings, showSaveDialog })`, wired in `registerIpc()`. Reads use `readDb`. | 1, 3, 5 |
| `src/preload/index.ts`, `src/renderer/src/lib/ipc.ts` | `projects.list / detail / export`. | 1, 3, 5 |

### 2.3 Frontend: `src/renderer/src/features/projects/`

| File | Responsibility | Phase |
|---|---|---|
| `app/nav.ts`, `app/Shell.tsx` | Route `'projects'` in the "See" group after Sessions. Render Projects with `range`, `PeriodControl`, `refreshKey`, `useProjectsState`, and the callbacks `onOpenSessions(filter)` and `onOpenSession(id)`. | 2 |
| `useProjectsState.ts` | Sort, search, open project, tab (PD16). | 2 |
| `useProjectList.ts`, `useProjectDetail.ts` | Fetch pattern copied from `useDashboard.ts` (key, stale guard, keep last data, retry, `noConsent`). | 2, 4 |
| `Projects.tsx`, `ProjectList.tsx` | `PageHeader` + `PeriodControl` + search + Export. `DataTable` with sortable columns, default cost descending, dashes, badges, change arrows (▲/▼ with text, so colour is not the only signal), `Money`/`Figure` for partial cost. Empty states: no sessions → Sources & sync; none in range → "Widen to All history". | 2 |
| `detail/ProjectDetail.tsx` + `detail/*Tab.tsx` | `BackButton`. Header with name, `PeriodControl`, Export. KPI strip (`KpiCard`/`KpiGrid`). `Tabs`: Overview (cost chart, by model, efficiency), Breakdowns (task, task type, tag with notes), Sessions (top 5 + all, Show all), Skills & subagents. Not-found state. | 4 |
| `components/charts/StackedBarChart.tsx` (new, or extend `BarChart`) | Daily cost stacked by model, using `modelSeries` from `SpendByModel.tsx` for series colours, a per-bucket tooltip with the model split, and a `role="img"` summary. Add it to `.claude/skills/frontend-design/references/components.md`. | 4 |
| `components/ui/DataTable.tsx` | Make `onRowOpen` fire on click too, with pointer and hover styles (as `components.md:52` already describes). Add a per-row `canOpen` so None rows are not clickable. | 2 |

### 2.4 Reference projects

Check `References/claude-usage` for per-project and per-model rollups and CSV output before Phase 1. Adapt ideas only, and check the licence first.

## 3. Phases

Phases 2 and 3 can run in parallel once Phase 1's contract is merged. Each phase ends with typecheck, lint and tests green, `graphify update .`, and its docs updated (conventions: change the spec and the implementation doc in the same change).

### Phase 1: List backend + Overview on labels 🔧
- **Scope:** contract (list), `repositories/projects.ts` (list queries), `domains/projects/list.ts`, IPC handler, preload, renderer `ipc.ts`. Switch Overview's Spend by project to labels (PD1).
- **Tests:**
  - `tests/backend/store/repositories/projects.test.ts` (temp SQLite): totals per label, renamed project, hours, last activity, unused, unknown.
  - `tests/backend/domains/projects/list.test.ts`: previous period for each preset and custom, hidden-change cases (PD4), partial and missing cost reasons, dashes for no usage, active days across a DST change, and **list cost = Overview `byProject` for the same range**.
  - Update `tests/backend/domains/dashboard/dashboard.test.ts` for label grouping.
  - IPC registration and validation tests (`tests/backend/ipc/register.test.ts`), and the consent gate.
- **Docs:** `Usage_Rollup_Implementation.md` §5 (Overview groups by label). Start `Projects_Implementation.md` (contract, list metrics).

### Phase 2: List UI ⚡
- **Scope:** nav and route, `useProjectsState`, `useProjectList`, `ProjectList`, the `DataTable` click and `canOpen` change, empty states, refresh on `refreshKey`. Until Phase 4, a row opens a detail placeholder.
- **Tests:**
  - `tests/frontend/features/projects/Projects.test.tsx` (`installApi` + a `projects` stub and factories in `tests/frontend/helpers/test-api.ts`): default sort, sorting every column, search, badges, dashes, partial mark, change tooltip reasons, empty states, refetch after sync, state kept after navigating away.
  - Update `DataTable.test.tsx` and `Shell.test.tsx` (sidebar item).
  - e2e `tests/e2e/projects/projects-list.spec.ts`: seed two projects with `writeAgedSession(..., {cwd})`, pick All history, check rows, check the cost matches Overview, no console errors, no `SECRET_`.
- **Docs:** frontend-design `components.md` (DataTable row click).

### Phase 3: Detail backend 🧩
- **Scope:** `projects:detail` with every section in spec §5 (PD3, PD9–PD13). Reuse `attributeSkills`, `matchCalledSkills`, `costFigure`, `sessionResponses`, `sessionToolEvents` and `sessionSubagentRuns`.
- **Tests:** `tests/backend/domains/projects/detail.test.ts` on a fixture with several sessions, models, tasks, tags and skills:
  - task rows add up to the total; task type and tag rows can add up to more, and there is a None row
  - cache hit rate is empty when tokens are null
  - per-model effective $/M
  - top 5 order
  - skills grouped across sessions, with attributed cost null where it cannot be computed
  - per-hour and per-100-lines over started-in-range sessions, empty when the measure is 0
  - hourly, daily or weekly buckets in local time
  - `not_found` after a rename or delete
  - no text fields in the result (privacy test)
- **Docs:** `Projects_Implementation.md` detail section and metric definitions.

### Phase 4: Detail UI 🧩
- **Scope:** `ProjectDetail` with its tabs, KPI strip, `StackedBarChart`, tables, navigation to Sessions filtered or to a session (PD9), not-found state, Back keeping list state, focus to `h1` after Back.
- **Tests:**
  - `tests/frontend/features/projects/ProjectDetail.test.tsx`: tabs, multi-label notes, None row not clickable, breakdown click calls `sessions.update` with project, value and dates, skills not clickable, not-found link, partial cost reason.
  - `tests/frontend/components/charts/StackedBarChart.test.tsx`.
  - e2e `projects-detail.spec.ts`: open a project, switch tabs, click a task → the Sessions list is filtered (chips shown), Back keeps the sort and search, keyboard reachability (add to `tests/e2e/accessibility/keyboard.spec.ts`).
- **Docs:** `components.md` (StackedBarChart), `Projects_Implementation.md` UI notes.

### Phase 5: CSV export 🔧
- **Scope:** `csv.ts`, `export.ts`, `projects:export`, injected `showSaveDialog`, Export buttons on the list and the detail with a Toast ("Exported projects" / "Export cancelled" / error).
- **Tests:**
  - `tests/backend/domains/projects/csv.test.ts`: fixed header order, quoting, injection guard, empty not 0, `cost_status` values, ISO dates, integer tokens, no conversation text (seed `SECRET_` in titles or prompts and check that only the user-editable title appears, as spec §3 allows), search respected.
  - `export.test.ts` with a fake dialog: saved, cancelled, `not_found`.
  - A frontend test for the button and toast.
  - e2e: stub the dialog path through an env or test hook (as the Sources folder dialog does), then read the file.
- **Docs:** CSV columns table in `Projects_Implementation.md` (spec §8 says they are fixed there).

### Phase 6: Docs close-out 🔧
- `Projects_Spec.md`:
  - set §11 acceptance statuses, with test evidence
  - §5.2: skills not clickable (PD8), None rows not clickable (PD9)
  - §5.2.1: bucket sizes (PD3)
  - §2: range shared with Overview (PD2)
- `Projects_Implementation.md`: finish it, with a source map like the other implementation docs.
- `docs/README.md`: add a Projects row with spec, plan and implementation.
- `docs/architecture/Architecture.md`: new IPC channels and the save-dialog dependency.
- `Directory_Structure.md`: `features/projects`, `domains/projects`.
- Delete or archive this plan once the implementation doc covers it.

## 4. Risks

| Risk | Mitigation |
|---|---|
| Skill attribution on read across many sessions is slow (PD13) | Compute only in `projects:detail`. Batch-read responses, tool events and runs for all in-range sessions in one query each, then group in memory. Add a perf case to `vitest.perf.config.ts` if a large fixture exceeds about 200 ms. Fall back to a derived table later, which would need a spec change. |
| The Overview switch to labels changes figures users already know | Covered by the Phase 1 dashboard test. Mention it in the PR description. |
| Breakdown → Sessions counts differ for sessions that cross the range boundary (PD9) | Documented. No new filter logic, as the spec requires. |
| CSV injection or leaking text | Injection guard, fixed column list, and a `SECRET_` privacy test. |

## 5. Verification

- `npm run typecheck`, `npm run lint`, `npm run test` (backend + frontend), `npm run test:e2e` (with the e2e lock if Parallel_Features P3 exists).
- Manual run (`/run` skill): sync real history, then check that Projects list cost = Overview Spend by project for 7 days, 30 days and All history. Rename a project in Labels while its detail is open → "This project no longer exists". Export both CSVs and open them in a spreadsheet. Check dark mode and keyboard-only use.
- `graphify update .` after code changes.
