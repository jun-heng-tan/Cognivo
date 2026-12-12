# Phase 4 plan: Projects detail UI

Scope: [Projects_Plan.md](../Projects_Plan.md) §3 Phase 4 (PD8, PD9, PD15, PD16) on top of the Phase 3 contract (`projects:detail`, [Projects_Implementation.md](../Projects_Implementation.md) §2, §3a). Binding orchestrator decisions: OD1–OD30 in [PROGRESS.md](PROGRESS.md). UI reference: `prototype/projects_page.html` (detail: `metrics` L330-342, `chart` L344-360, sections L361-402, `detailB` L410-420, not-found L421-425); its range `<select>`, Export button, total rows and clickable skill rows are not copied.

Status: **implementing** (2026-12-12). Approved with OD31–OD39; OD36 sets a 5-card KPI strip.

## 1. What exists (reused)

| Thing | Where | Use in Phase 4 |
|---|---|---|
| Contract | `src/shared/contract/projects.ts:84-209` (`ProjectTokens`, `ProjectErrorRate`, `ProjectUnitCost`, `ProjectHeadline`, `ProjectCostBucket`, `ProjectModelRow`, `ProjectBreakdownRow`, `ProjectSessionRow`, `ProjectSkillRow`, `ProjectSubagentRow`, `ProjectDetail`, `ProjectDetailResult`) | Types only, no change. |
| Renderer IPC | `src/renderer/src/lib/ipc.ts:68-72` (`ipc.projects.detail`) | Called by `useProjectDetail`. |
| Range info | `src/shared/contract/dashboard.ts:22-28` (`DashboardRangeInfo`: `id`, `fromIso`, `toIso`, `granularity`, `timeZone`) | Bucket unit, Sessions date filter. |
| **Sessions filter state** | `src/shared/contract/sessions.schema.ts:21-43` (`SessionListQuery`); `features/sessions/useSessionsState.ts:5` (`SessionsFilters = Omit<SessionListQuery,'page'>`), `:7-19` defaults, `:88,111-114` `update(patch)` merges and goes to page 1 (clears selection), `:78,109` `openSession(id)`, `:79,110` `closeSession()` | See below. |
| Sessions chips | `features/sessions/AppliedFilters.tsx:26-80` (labels "Project", "Task type", "Task", "Tag", "Date"; remove button `Remove task JIRA-1`) | e2e asserts the chips. |
| Shell | `src/renderer/src/app/Shell.tsx:52` sessions store, `:54` projects store, `:57-69` `navigate` (requestLeave → `closeSession`, `closeProject`, `setRoute`), `:71-80` `onRangeLoaded`, `changeRange`, `:202-216` Projects element | Add two callbacks (§2.6). |
| Leave guard | `src/renderer/src/app/leave-guard.tsx:39-42` (`requestLeave(proceed)` runs `proceed` synchronously unless a session has unsaved edits) | The callbacks run inside it. |
| Projects page | `features/projects/Projects.tsx:13-32` props, `:59-65` focus `h1` after Back, `:72-73` placeholder branch (replaced) | Render `ProjectDetail`. |
| Placeholder | `features/projects/ProjectDetailPlaceholder.tsx:1-32` (focus `main h1` on open `:18-20`) | Deleted; focus logic moves to `ProjectDetail`. |
| Page state | `features/projects/useProjectsState.ts:28-58` | Add `detailTab` (PD16). |
| Fetch pattern | `features/projects/useProjectList.ts:24-64` (settled key, stale guard, keep data, `retry`, `noConsent`), `app/ranges.ts` `selectionKey` | `useProjectDetail` copies it. |
| List cells | `features/projects/ProjectList.tsx:25` `NO_USAGE`, `:27-32` `CHANGE_REASON`, `:34-40` `KIND_BADGE`, `:45-57` `partialText`, `:60-67` `Dash`, `:69-80` `KindBadge`, `:82-96` `CostCell`, `:120-140` `RatingCell`; `rows.ts:13-15` `isPartial` | Move to `cells.tsx` and reuse in the detail tables. |
| DataTable | `components/ui/DataTable.tsx:25-36` props (`onRowOpen`, `canOpen`), `:103-111` rows (`data-openable`, `tabIndex` only when openable) | Every detail table; `canOpen` for None rows. |
| KPI | `components/ui/KpiCard.tsx:5-28` (`label`, `value`, `format`, `certainty`, `rule`, `unavailableReason`, `footnote: string`), `:31-37` `KpiGrid` (4-up, 2-up narrow); pattern `features/dashboard/sections/KpiRow.tsx:6-44` | KPI strip. |
| Figure | `components/ui/Figure.tsx:4-58` (`format`: number, usd, percent, tokens, duration) | Efficiency figures; add `rating` format (§2.8). |
| StatRow | `components/ui/StatRow.tsx:9-15` (a `role="group"` row of Figures) | Efficiency panel. |
| Tabs | `components/ui/Tabs.tsx:20-82` (`label`, `tabs`, `value`, `onChange`, `idBase`, `count`), `TabPanel` `:85-99` | Four tabs. |
| Other UI | `BackButton.tsx:8-18`, `Panel.tsx:13-35` (`title`, `aside`, `headingLevel`), `EmptyState.tsx:12-26`, `Banner`, `Button`, `Tooltip.tsx:20-41`, `Money.tsx:5-32` (`ESTIMATED_RULE`), `ProgressBar.tsx` (`label`, `value`), `SeriesSwatch.tsx:3-29` (`Series`, `SERIES_BG`), `CertaintyMark`, `layout/PageHeader.tsx:13-33` (h1 `tabIndex=-1`, `description: string`, `actions`, `children`) | Page frame. |
| Charts | `components/charts/BarChart.tsx:1-66` (HTML flex bars, hatched null bar `:43-48`, first/middle/last axis `:33-35`, `role="img"` summary `:21-28`); `LineChart.tsx:46-222` (roving `tabIndex` + arrow keys `:84-109`, "View as table" toggle `:134-155`, polite readout `:215-217`) | `StackedBarChart` copies the bar look from BarChart and the keyboard and table toggle from LineChart. |
| Model colours | `features/dashboard/sections/SpendByModel.tsx:12-22` `modelSeries` (top 3 priced → series 1-3, the rest 4); "Other models" fold `:44-48` | Move to `components/charts/modelSeries.ts` (features must not import each other's internals, conventions §1, OD17), generalised to `{ model, microUsd }`. |
| Spend chart copy | `features/dashboard/sections/SpendPerDay.tsx:8-45` ("Spend per day", rule text, "Dashed bars mean no priced usage in that day.") | Same wording for Cost over time. |
| Formatters | `lib/format.ts`: `formatUsd:2`, `formatCount:16`, `formatTokens:21`, `formatPercent:38`, `formatChange:52`, `formatRating:60`, `NOT_AVAILABLE:67`, `formatDateTime:70`, `formatDate:83`, `formatBucket:90`, `reasonText:122` (has `no_tool_calls`, `incomplete`, `no_responses`) | All text. |
| Dates | `lib/dates.ts:4` `Ymd`, `:14` `toYmd` (renderer local zone only) | Add a zone-aware helper (§2.7). |
| Session title | `features/sessions/SessionCard.tsx:15-20` ("Untitled session · date, time") | Same fallback for title-less rows (copied, not imported). |
| Test helpers | `tests/frontend/helpers/test-api.ts:78-110` (`projectRow`, `idleProjectRow`, `projectPage`), `:541-544` `projects.detail` stub (default `not_found`); `features/dashboard/test-data.ts:11` range `timeZone: 'UTC'` | Add `projectDetail()` factories. |
| Frontend tests to update | `tests/frontend/features/projects/Projects.test.tsx:339-361` (asserts the placeholder text at `:347`); `tests/frontend/app/Shell.test.tsx:75-95` pattern | |
| e2e | `tests/e2e/projects/projects-list.spec.ts:11-146` (seeding with `writeAgedSession(..., {cwd})`, `projectRow`, `nav`, console-error capture); label setting in `tests/e2e/sessions/session-detail.spec.ts:16-19,39-42,84-93` (rail combobox "Task", Enter, Update); `tests/e2e/accessibility/keyboard.spec.ts:70-80` (grant by keyboard) | New spec and one keyboard test. |

### Sessions filter state: exactly what it accepts

- `projects`, `tasks`, `taskTypes`, `tags`, `models`: arrays of **names** (not ids), each 1-200 characters, at most 50 (`matchList`, `sessions.schema.ts:16-19`). Matching ignores case in SQL (`session-list.ts:69,120`). A project name matches labelled sessions **and** unlabelled sessions of that folder (or "Unknown"), the same key as the Projects detail (OD5).
- `from`, `to`: `Ymd` strings (`'YYYY-MM-DD'`, whole local days, inclusive) on the session **start**, or `null`; `from <= to` is refined.
- Also `search: string`, `rating: RatingFilter` (null = any), `sort`. `update(patch)` **merges**: fields not in the patch keep their old values.
- The Projects detail name can be up to 1000 characters (folder names, `Projects_Implementation.md` §2); a name over 200 would fail the Sessions schema (see Q3).

## 2. Components and hooks

### 2.1 `useProjectsState` (PD16)

```ts
export const PROJECT_DETAIL_TABS = ['overview', 'breakdowns', 'sessions', 'tooling'] as const
export type ProjectDetailTab = (typeof PROJECT_DETAIL_TABS)[number]
// ProjectsStore gains:
detailTab: ProjectDetailTab            // default 'overview'
setDetailTab: (tab: ProjectDetailTab) => void
```
Kept when opening another project and when leaving the page (like Sessions' `detailTab`, Q2).

### 2.2 `useProjectDetail.ts` (new)

```ts
export interface ProjectDetailState {
  data: ProjectDetail | null   // last loaded for THIS project; kept while the next loads and after a failure
  loading: boolean
  failed: boolean
  noConsent: boolean
  notFound: boolean
  retry: () => void
}
export function useProjectDetail(
  range: DashboardSelection, project: string, refreshKey: number, enabled = true
): ProjectDetailState
```
Copy of `useProjectList`: key `${selectionKey(range)}:${project}:${refreshKey}:${attempt}`; `Settled` also stores `project`, and `data` is returned only when `settled.project === project` (so another project's figures never flash). `not_found` → `{ data: null, notFound: true }`; `no_consent` → `noConsent`. It refetches on range, `refreshKey` (sync), Try again, and every mount (returning to the page).

### 2.3 `cells.tsx` (new, moved from `ProjectList.tsx`)

`NO_USAGE`, `CHANGE_REASON`, `partialText`, `Dash`, `KindBadge`, `CostCell`, and `RatingCell` changed to take `rating: ProjectRating | null` (list passes `row.rating`). `ProjectList.tsx` imports them; its behaviour and tests do not change.

### 2.4 `detail/ProjectDetail.tsx`

```ts
export interface ProjectDetailProps {
  name: string
  range: DashboardSelection
  onRangeChange: (range: DashboardSelection) => void   // Widen to All history
  period: ReactNode                                    // the shell's PeriodControl
  refreshKey: number
  now: number
  actions?: ReactNode                                  // SyncButton (Export joins in Phase 5)
  tab: ProjectDetailTab
  onTab: (tab: ProjectDetailTab) => void
  onBack: () => void
  onOpenSessions: (filter: ProjectSessionsFilter) => void
  onOpenSession: (sessionId: string) => void
  onNoConsent?: () => void
}
```
State: `useProjectDetail(range, name, refreshKey)` only. Focus `main h1` when `name` changes (moved from the placeholder). Renders, in order: `BackButton to="Projects"`, `PageHeader` (title = `name`, description = meta line, `actions`, children = `period`), then the state body (§3.1). `Projects.tsx` renders it when `openProject !== null` and passes `store.detailTab`, `store.setDetailTab`, `closeProject`.

`ProjectSessionsFilter` (exported from `detail/sessionsFilter.ts`, typed from `@shared/ipc-contract` so Projects does not import the Sessions feature):
```ts
export type ProjectSessionsFilter = Pick<SessionListQuery,
  'search' | 'projects' | 'models' | 'taskTypes' | 'tasks' | 'tags' | 'rating' | 'from' | 'to'>
export type BreakdownKind = 'task' | 'taskType' | 'tag'
/** Every filter set, so stale Sessions filters never narrow the result (Q1). Sort is kept. */
export function sessionsFilterFor(project: string, kind: BreakdownKind, value: string,
  range: DashboardRangeInfo): ProjectSessionsFilter
// → { search: '', models: [], rating: null, projects: [project], tasks: [], taskTypes: [], tags: [],
//     [kind's key]: [value], ...rangeDays(range) }
```

### 2.5 Tabs (`detail/*Tab.tsx`), each takes `{ data: ProjectDetail }` plus callbacks

| File | Props | Local state |
|---|---|---|
| `OverviewTab.tsx` | `data` | none |
| `BreakdownsTab.tsx` | `data`, `onOpen(kind, value)` | none |
| `SessionsTab.tsx` | `data`, `onOpenSession(id)` | `showAll: boolean` (first 10 rows, Q4) |
| `ToolingTab.tsx` | `data` | none |
| `KpiStrip.tsx` | `headline: ProjectHeadline` | none |
| `CostOverTime.tsx` | `costSeries`, `byModel`, `granularity` | none |

`detail/sessionRow.ts`: `sessionTitle(row)` ("Untitled session · date, time" fallback).

### 2.6 Shell callbacks (PD9)

```ts
const { update, openSession } = sessions
const openSessionsFiltered = useCallback((f: ProjectSessionsFilter) =>
  requestLeave(() => { closeSession(); closeProject(); update(f); setRoute('sessions') }), [...])
const openSessionFromProject = useCallback((id: string) =>
  requestLeave(() => { closeProject(); setSelected([]); openSession(id); setRoute('sessions') }), [...])
```
`navigate('sessions')` is not reused for the second, because it calls `closeSession()` (`Shell.tsx:63`). The existing route effect (`Shell.tsx:105-112`) moves focus to the new `h1`. `Projects` gains `onOpenSessions` and `onOpenSession` props and passes them through.

### 2.7 `rangeDays` (Sessions dates)

- `lib/dates.ts`: `ymdInZone(iso: string, timeZone: string): Ymd` (Intl `formatToParts`, so a range resolved in main's zone gives the same days main used).
- `app/ranges.ts`: `rangeDays(r: DashboardRangeInfo): { from: Ymd | null; to: Ymd | null }`. All history (`id === 'all'`) or `fromIso === null` → both null (so an old Date filter is cleared). Otherwise `ymdInZone(fromIso)`, `ymdInZone(toIso)` (custom `toIso` is the last millisecond of the last day, so it stays on that day).

### 2.8 Small shared changes

- `components/charts/modelSeries.ts`: `modelSeries(models: readonly { model: string; microUsd: number | null }[]): Map<string, Series>` and `OTHER_MODELS = 'Other models'`; `SpendByModel` imports it (maps nothing: `DashboardModelRow` already has both fields).
- `Figure` (and so `KpiCard`): `format: 'rating'` → `formatRating(value)` with unit "/ 5". Needed because the KPI rating must show one decimal and components may not round.

### 2.9 `components/charts/StackedBarChart.tsx` (new; recommended over extending `BarChart`, Q5)

```ts
export interface StackedSeries { key: string; label: string; series: Series }
export interface StackedBucket {
  key: string
  label: string                 // already formatted (formatBucket)
  total: number | null          // null: no priced usage, drawn hatched, never zero
  values: readonly (number | null)[]   // aligned with series; null/0 draws no segment
}
export interface StackedBarChartProps {
  title: string                 // "Cost per day"
  series: readonly StackedSeries[]   // at most 4 (series colours 1-4)
  buckets: readonly StackedBucket[]
  format: (value: number) => string  // formatUsd
  summary?: string
}
```
- Look: BarChart's 120 px flex row, but each bucket is a column whose segments stack from the baseline (`flex-col-reverse`), heights `value / maxTotal`, a 2 px panel-coloured gap between segments (dataviz), rounded top on the top segment only, series colour from `SERIES_BG`. Null total: BarChart's hatched bar. First / middle / last axis labels.
- Interaction (dataviz "the mark is the hit target"): each bucket is a full-height transparent hit column with `role="img"`, `aria-label` = "Oct 3: ≈ $1.20. claude-opus-4: ≈ $1.00; claude-sonnet-4: ≈ $0.20." (or "Oct 3: Not available"), roving `tabIndex` (one Tab stop; ArrowLeft/Right, Home, End move, as LineChart). Hover or focus shows one tooltip above the bucket (visual only, `aria-hidden`, `bg-tooltip/85 text-tooltip-ink`): bucket label, total in bold, then one row per series with a value (short series-colour line key, name, value). The hovered column gets `bg-accent-soft`.
- Legend under the chart (only when there are 2+ series): `SeriesSwatch` + name per series, in order.
- "View as table" / "View as chart" toggle (`aria-pressed`, as LineChart): a `DataTable` with Period, Total, and one column per series ("Not available" for null).
- The wrapper is a `<figure>` labelled by the title with the generated summary as description: "Cost per day: 30 bars, 4 with no data. Highest: Oct 3, ≈ $1.20."
- Motion: heights use `duration-(--duration-data)`, none under reduced motion (existing base rule).

`CostOverTime` builds its input from main's figures only (PD15): series = the first three models of `costSeries.models` that `modelSeries` colours 1-3, plus "Other models" (series 4) when more exist; a bucket's "Other models" value is the sum of the remaining `byModel` entries (the same fold `SpendByModel` does, `:44-48`); `total` = `bucket.microUsd`.

## 3. Layout and copy

### 3.1 Page states (in order of precedence)

| State | Body after header |
|---|---|
| `enabled` false | Header only (as the list). |
| loading, no data | `<p aria-busy>` "Loading the project" |
| `noConsent` | Banner info "This project is hidden until consent is granted." |
| `notFound` | Panel + `EmptyState` (h2) **"This project no longer exists"** / "It was renamed or deleted in Settings → Labels." / action Button **"Back to Projects"** (calls `onBack`). Header still shows the name as h1 (so the Back focus rule and the list test keep working), with no description. |
| failed, no data | Banner error "The project could not be loaded. Choose Try again." + Try again |
| `kind === 'unused'` (OD28) | Panel + `EmptyState` **"No sessions use this project yet"** / "It was added in Settings → Labels. Set it as the project of a session in Sessions to see its cost and activity here." No KPI, no tabs. |
| `headline === null` (no usage in the range) | Banner info **"No usage in this period."** "This project has sessions, but none in the period you chose." + **Widen to All history** (`onRangeChange({range:'all'})`), or "No usage recorded yet." when the range is All history. No KPI, no tabs. |
| data | (failed refresh → error Banner "The latest figures could not be loaded. Choose Try again.") KPI strip, partial note, Tabs, tab panel. |

### 3.2 Header

- `BackButton` "← Back to Projects".
- `PageHeader` title = project name; description (meta line, `·` separated): `Unknown folder` (kind unknown) · `First activity Oct 3, 2026` · `Last activity Oct 30, 2026` (`formatDate`; absolute, since `description` is a string and relative times need a title). Omitted parts when null. Actions: SyncButton. Children: the shared `PeriodControl`.

### 3.3 KPI strip (`KpiGrid columns={5}`, 5 cards as the prototype's `kstrip`; OD36 overrides Q6)

| Card | Value | Certainty / rule | Footnote |
|---|---|---|---|
| Cost | `cost.microUsd`, usd | `cost.label`; `ESTIMATED_RULE`; `unavailableReason = reasonText(cost.reason)` when null | Change: "▲ 23% vs previous period · was ≈ $10.03"; hidden: "Not compared. " + `CHANGE_REASON[reason]` |
| Tokens | `tokens.total`, tokens | measured; "Input, output, cache read and cache write tokens in this period." ; null → "Missing token counts" | "Input 1.2M · output 300k · cache read 900k · cache write 200k" ("not available" for a null kind) |
| Sessions | `sessions` | measured; "Sessions with usage in this period." | "3 active days" |
| Avg rating | `rating.avg`, rating ("4.2 / 5") | measured; "The mean of rated sessions only. Unrated sessions are not counted as 0." ; null → "None of the 5 sessions is rated" | "3 of 5 sessions rated" |
| Cache hit rate | `cacheHitRate`, percent | measured; "Cache read ÷ (input + cache read + cache write) tokens. Cached tokens cost far less than uncached ones." ; null → "Missing token counts" | "Cache read ÷ all input tokens" |

`KpiGrid` gains `columns?: 4 | 5` (default 4): 5 → `narrow:@min-[900px]:grid-cols-5` (two-up on narrow windows, as today). Registered in `components.md`.

**Partial cost note** (under the strip, only when `isPartial(cost)`): `<p class="text-sm text-ink-muted">` with `partialText(cost)`, e.g. "Partial cost: 2 responses use a model with no price and are left out. The real cost is higher."

### 3.4 Tabs (`Tabs label="Project views" idBase="project-detail"`)

Labels: **Overview**, **Breakdowns**, **Sessions** (count = `headline.sessions`), **Skills & subagents**.

**Overview**
1. Panel **"Cost per day"** (unit from granularity: hour/day/week, as SpendPerDay), aside `CertaintyMark estimated` with rule "Estimated from token usage at API list prices, summed per period. A dashed bar means no priced usage in that period." Muted line: "Dashed bars mean no priced usage in that day. Hover or focus a bar for the split by model." Then `StackedBarChart`. All buckets null → `EmptyState` (h3) "No cost to chart" / "Cost is not available for any day in this period."
2. Panel **"Cost by model"**: DataTable caption "Cost by model in this period", columns Model (`SeriesSwatch` + bold name; "Unknown model" for `'unknown'`), Cost (`CostCell`), Share (`ProgressBar` label "Share of cost: model"), Tokens (abbreviated, full in `title`; null → "Not available"), Cache hit (`formatPercent`, dash with "Missing token counts"), Cost per million tokens (`Money` of `microUsdPerMTokens`, dash "Not available" when null). Not openable. Note: "Cache hit is cache read ÷ (input + cache read + cache write). Cost per million tokens is the model's cost ÷ its tokens."
3. Panel **"Efficiency"**: `StatRow label="Efficiency"` of `Figure`s:
   - Avg cost per session (usd, `cost.label`, rule "Cost ÷ sessions in this period."; partial adds the same rule sentence "Partial, like the cost.")
   - Error rate (percent, measured, rule "n of m tool calls with a known outcome failed in this period."; null → `reasonText('no_tool_calls')`)
   - Cost per active hour (usd, estimated, rule "Whole-session cost ÷ measured API time, over the n sessions started in this period that have both."; null → "No session in this period has a measured time")
   - Cost per 100 lines changed (usd, estimated, rule "Whole-session cost ÷ lines added and removed, over the n sessions started in this period. A rough signal, not a score: AI can inflate line counts."; null → "No session in this period has line counts")
   - Active days (number, measured, rule "Days with usage in this period, in your time zone.")

**Breakdowns** — three Panels, each a DataTable with columns {Task | Task type | Tag}, Sessions, Cost (`CostCell`), Tokens, Avg rating (`RatingCell`):
- **By task**, caption "Tasks of this project. Select a task to see its sessions.", note: "Each session has at most one task, so these rows add up to the project total."
- **By task type**, note: "A session can have several task types and counts in each, so these rows can add up to more than the project total."
- **By tag**, note: "A session can have several tags and counts in each, so these rows can add up to more than the project total."
- None row: name cell `<i class="text-ink-muted">None</i>` with `title` "Sessions without a task" (type, tag); `canOpen` false. One shared note under the three when any None row exists: "The None rows cannot be opened, because Sessions cannot filter on a missing value." Plus "Sessions filters by start date, so its counts can differ slightly for sessions that cross the edge of this period." (PD9 note).
- Row open → `onOpenSessions(sessionsFilterFor(name, kind, value, data.range))`.

**Sessions**
1. Panel **"Most expensive sessions"**, aside "Top 5 by cost in this period": DataTable Title (bold; fallback "Untitled session · …"), Started (`formatDateTime`, dash "Start not recorded"), Cost (`CostCell`). Rows open the session.
2. Panel **"Sessions"**, aside "n in this period · newest first": DataTable Title, Started, Task, Task types (comma list), Tags, Rating ("4 / 5" or dash "Not rated"), Cost, Tokens. Rows open the session. First 10 rows, then a link-style button **"Show all n sessions"** / **"Show fewer"** (`aria-expanded`).

**Skills & subagents**
1. Panel **"Skills"**, aside "Top 5 by uses": DataTable Skill, Uses, Sessions, Attributed cost (`Money` from the `Figure`; null → "Not available · No responses attributed"). Not openable (PD8). Note: "Attributed cost follows the skill attribution in a session's detail. Skills cannot be opened in Sessions yet." Empty → `EmptyState` h3 "No skills used" / "No skill was called in this period."
2. Panel **"Subagents"**: DataTable Type ("Unknown type" when null), Runs. Note: "Counts only: runs with at least one response in this period." Empty → "No subagents ran" / "No subagent ran in this period."

Layout: Panels stacked with the page's 16 px gap; Breakdowns and Skills put their second and third panels in a two-column grid on wide windows (`narrow:grid-cols-2`, one column below 1000 px), as the prototype's `g2`.

## 4. Tests mapped to scope

| Test | Covers |
|---|---|
| `tests/frontend/features/projects/ProjectDetail.test.tsx` (new; harness renders `Projects` with a `useProjectsState` store, as `Projects.test.tsx:30-48`, plus `onOpenSessions`/`onOpenSession` spies) | Request (`selection`, `project`); h1 focused on open; meta line; KPI values and footnotes (change shown, each hidden reason); **partial cost reason** (strip note text, `partial` tag in the model row) and null cost reason; **tabs** (four tabs, arrow keys switch, the tab survives Back and reopening); Overview chart legend and model table; Efficiency figures and their null reasons; **multi-label notes** on task type and tag, add-up note on task; **None row not clickable** (no `data-openable`, no tabIndex, click does nothing); **breakdown click calls the callback with project, value and dates**: task (30 days → `from`/`to` from the UTC range), task type, tag, All history → `from: null, to: null`, custom → its days, and the other filters reset; **skills not clickable**; null skill cost reason; subagent "Unknown type"; top-session click and session-row Enter call `onOpenSession(id)`; Show all / Show fewer; **not-found** message and "Back to Projects" returns to the list with focus on the list h1; unused state; no-usage banner and Widen; loading, failure + Try again, failed refresh keeps data, `no_consent`; refetch on `refreshKey` and range change; a stale response for another project is ignored. |
| `tests/frontend/components/charts/StackedBarChart.test.tsx` (new) | Segment heights proportional to values, stacked in series order; hatched null bucket with "Not available"; zero-value segments not drawn; per-bucket `aria-label` with the model split; hover and focus show the tooltip with total and per-series rows; roving tabindex, ArrowLeft/Right, Home, End; legend names every series, none for one series; summary text (highest, buckets with no data); table toggle shows Period, Total and per-series columns. |
| `tests/frontend/app/Shell.test.tsx` (extend) | A task row → Sessions page with chips "Project payments-api", "Task JIRA-1", "Date …"; a session row → the session detail h1; then the sidebar Projects shows the list with sort and search kept. |
| `tests/frontend/features/projects/Projects.test.tsx:339-361` (update) | Serves a detail; asserts the detail instead of the placeholder text. |
| `tests/frontend/components/ui/Figure.test.tsx` or `KpiCard` test (extend whichever exists) | `format="rating"` ("4.2 / 5"). |
| `tests/frontend/features/dashboard/*` | Unchanged; `SpendByModel` keeps its colours after `modelSeries` moves (existing tests). |
| `tests/e2e/projects/projects-detail.spec.ts` (new) | Seed alpha ×2, beta ×1 (`projects-list.spec.ts:11-18`). Set Task "JIRA-1" on the newest session through the Sessions detail rail (`session-detail.spec.ts:84-93` pattern). Projects → 7 days → sort by Tokens, search "a" → open alpha: h1, KPI Sessions "2"; switch every tab (by click); Breakdowns: By task has JIRA-1 and None, None row has no `data-openable`; click JIRA-1 → Sessions h1, chips Project alpha, Task JIRA-1 and Date, one session card. Sidebar Projects → list, search "a" and Tokens sort kept. Open alpha → Back → sort and search kept, list h1 focused. Sessions tab → click a row → session h1. No console errors, no `SECRET_`. |
| `tests/e2e/accessibility/keyboard.spec.ts` (new test) | Grant by keyboard (as `:70-80`), focus sidebar Projects + Enter, focus a row + Enter → detail h1 focused; Tab until the selected tab is focused; ArrowRight/End/Home switch tabs (selected tab focused, panel changes); Sessions tab, Tab to the first openable row, Enter → session h1. OI2: re-run on a failure before concluding. |

## 5. Docs changes

- `.claude/skills/frontend-design/references/components.md`: Charts table row **`StackedBarChart`** (built, path, props and rules above); note `modelSeries` in `components/charts/modelSeries.ts`; `Figure`/`KpiCard` `format="rating"`; `KpiGrid columns={5}`.
- `docs/features/Projects_Implementation.md`: Status → Phase 4; new **§4a Detail UI** (route and state incl. `detailTab`, fetch, header, KPI strip, tabs and sections, None and skill rows, Sessions navigation with the exact filter set and `rangeDays`, the start-date note, states: not found, unused, no usage, errors); §4 "Opening a row" no longer mentions the placeholder; source map (`useProjectDetail`, `cells.tsx`, `detail/*`, `StackedBarChart`, `modelSeries`, `rangeDays`, `ymdInZone`, Shell callbacks); tests table.
- `PROGRESS.md` is the orchestrator's; nothing else.

## 6. Implementation steps

Each step ends with `npm run typecheck` passing.

- [x] 1. Move the list cells to `features/projects/cells.tsx` (`RatingCell` takes `ProjectRating | null`); `ProjectList.tsx` imports them. Run `Projects.test.tsx`.
- [x] 2. Move `modelSeries` to `components/charts/modelSeries.ts` (generalised, `OTHER_MODELS`); `SpendByModel` imports it. Run dashboard tests.
- [x] 3. Add `Figure` `format: 'rating'` (with unit) and `KpiGrid columns?: 4 | 5` (OD36), with tests.
- [x] 4. Add `ymdInZone` (`lib/dates.ts`) and `rangeDays` (`app/ranges.ts`).
- [x] 5. Build `StackedBarChart.tsx` and `StackedBarChart.test.tsx`; register it in `components.md`.
- [x] 6. `useProjectsState`: `detailTab`, `setDetailTab`.
- [x] 7. `useProjectDetail.ts`; `projectDetail()` (+ `unusedProjectDetail`, `idleProjectDetail`) factories in `tests/frontend/helpers/test-api.ts`.
- [x] 8. `detail/sessionsFilter.ts` (`ProjectSessionsFilter`, `sessionsFilterFor`) and `detail/sessionRow.ts`.
- [x] 9. `detail/ProjectDetail.tsx` with header, states (§3.1) and `KpiStrip.tsx` + partial note; tab row with empty panels. Wire it in `Projects.tsx` (new props `onOpenSessions`, `onOpenSession`), delete `ProjectDetailPlaceholder.tsx`, update `Projects.test.tsx:339-361`.
- [x] 10. Shell: `openSessionsFiltered`, `openSessionFromProject`, passed to `Projects`.
  - Deviation: done together with step 9, because the new required `Projects` props fail typecheck in Shell until it passes them. Tab files were created as stubs in step 9 and filled in steps 11-14.
- [x] 11. `CostOverTime.tsx` + `OverviewTab.tsx` (chart, Cost by model, Efficiency).
- [x] 12. `BreakdownsTab.tsx` (three tables, notes, None rows, `canOpen`).
- [x] 13. `SessionsTab.tsx` (top 5, all sessions, Show all).
- [x] 14. `ToolingTab.tsx` (skills, subagents).
- [x] 15. `ProjectDetail.test.tsx` (every case in §4); extend `Shell.test.tsx`. `npm run lint`, `npm run test`.
- [x] 16. e2e `projects-detail.spec.ts` and the keyboard test; `npm run build` then run both specs (plus `projects-list.spec.ts`); re-run the keyboard spec once on a failure (OI2).
- [x] 17. Docs (§5); `graphify update .`; final typecheck, lint, tests. Walk the `frontend-design` checklist (conventions §9) in light and dark and at a narrow width.
  - Deviation notes: deep imports in `detail/` use the `@renderer/...` alias (lint rule). `npm run test` exits 1 on an unhandled `onLeaveRequested` error from `tests/frontend/features/recovery/Recovery.test.tsx` that also happens on a clean `b745f28` checkout (pre-existing, not Phases 1-4); every test passes. One run of `tests/frontend/features/projects` saw one failure that did not repeat in 3 re-runs.

## 7. Open questions (recommended option first; proceeding with it unless told otherwise)

1. **Other Sessions filters when opening from a breakdown.** PD9's patch only sets project, value and dates; `update` merges, so an old model, rating, search or other label filter would still narrow the list. **Recommend:** reset every filter and the search (keep the sort), so Sessions shows exactly the project and value. Alternative: merge as written.
2. **Detail tab when opening another project.** **Recommend:** keep the last tab (as Sessions keeps its detail tab; PD16 puts it in the store). Alternative: reset to Overview on each open (prototype).
3. **Project names over 200 characters** (folder names can be up to 1000; Sessions accepts 200). **Recommend:** breakdown rows of such a project are not openable (`canOpen` false) with the note "This project's name is too long to filter Sessions by."; rare, no Sessions change. Alternative: raise the Sessions limit (out of scope).
4. **All sessions table size.** **Recommend:** first 10 rows with "Show all n sessions" (prototype), no paging. Alternative: `Pagination` at 50 per page; revisit if a project has thousands of sessions in range.
5. **StackedBarChart as a new component vs extending BarChart.** **Recommend:** new component; BarChart stays a simple `role="img"` single series used by Overview, and the stacked one needs focusable buckets, a tooltip, a legend and a table toggle. Alternative: a `series` prop on BarChart.
6. **KPI strip size.** **Decided (OD36):** 5 cards (Cost, Tokens, Sessions, Avg rating, Cache hit rate) as the prototype; `KpiGrid` gets a `columns` prop. Error rate, averages, unit costs and active days stay in the Overview tab's Efficiency panel; first and last activity in the header meta line.
7. **No usage in the range.** **Recommend:** a banner with Widen to All history and no KPI or tabs (matches the list's empty-range pattern). Alternative: KPI strip of dashes and empty tabs.
8. **After opening a session from the detail, the project is closed**, so the session's Back goes to the Sessions list, not the project. **Recommend:** accept for v1 (Sessions has no "back to caller"); note it in the implementation doc.
9. **"Other models" sum in the chart** is a renderer sum of main's per-model values, as `SpendByModel` already does. **Recommend:** accept (display grouping, not a metric). Alternative: main returns at most 3 models + other (contract change).
