# Phase 2 plan: Projects list UI

Scope: [Projects_Plan.md](../Projects_Plan.md) §3 Phase 2 (PD2, PD6, PD15, PD16) on top of the Phase 1 contract (`projects:list`, [Projects_Implementation.md](../Projects_Implementation.md)). Binding orchestrator decisions: OD1–OD13 in [PROGRESS.md](PROGRESS.md). UI reference: `prototype/projects_page.html` (list view only); its range `<select>` and Export stub are not copied.

Status: **planning** (2026-12-12). No code changed yet.

## 1. What exists (reused)

| Thing | Where | Use in Phase 2 |
|---|---|---|
| Contract | `src/shared/contract/projects.ts:50-81` (`ProjectRow`, `ProjectListPage`, `ProjectListResult`, `ProjectChangeReason`, `ProjectKind`) | Types only, no change. |
| Renderer IPC | `src/renderer/src/lib/ipc.ts:66-69` (`ipc.projects.list`) | Called by `useProjectList`. |
| Range info type | `src/shared/contract/dashboard.ts:22-28` (`DashboardRangeInfo`) | `data.range` → PeriodControl span, earliest day. |
| Routes and nav | `src/renderer/src/app/nav.ts:3-4` (`Route`), `:7-27` (`NAV_GROUPS`, "See" group `:9-15`), `:31` (`isRoute`) | Add `'projects'` after Sessions. |
| Shell | `src/renderer/src/app/Shell.tsx:40` `ShellFrame`; range state `:43`; `refreshKey` `:44` (bumped by `useImportRun` `:47`); `span`/`earliest` `:45,:49`; Sessions store `:51`; `navigate` `:56-64`; `onLoaded` `:65-69`; `syncButton` `:121-129`; non-Overview branch `:161-191` (Sessions at `:170-180`); Overview `PeriodControl` `:202-211` | Own `useProjectsState`, route, share one `PeriodControl`, close the open project on navigate. |
| Period control | `src/renderer/src/app/PeriodControl.tsx:18-49` (props `value`, `onChange`, `today`, `earliest`, `span`) | Same instance config on Projects (PD2). |
| Range persistence | `src/renderer/src/app/ranges.ts:5-10` (`RANGE_OPTIONS`), `:17` `loadRange`, `:38` `saveRange` | Range changes from Projects are saved like Overview's. Add `selectionKey` here. |
| Fetch pattern | `src/renderer/src/features/dashboard/useDashboard.ts:14-61` (private `selectionKey` `:14-16`, settled key, stale guard, keep last data on failure, `retry`, `noConsent`); `features/sessions/useSessionList.ts:23-63` (adds `enabled`) | `useProjectList` copies `useSessionList` (with `enabled`) keyed like `useDashboard`. |
| Page-state pattern | `src/renderer/src/features/sessions/useSessionsState.ts:96-175` | `useProjectsState`: `useState` + `useCallback` + `useMemo` store. |
| Page pattern | `src/renderer/src/features/sessions/Sessions.tsx:39-291`: header `:103-110`, `!enabled` `:110`, open detail `:111-133`, loading/failed/noConsent `:141-162`, empty `:163-176`, search box classes `:261-269`, focus `h1` after Back `:81-87` | Same structure for `Projects.tsx`. |
| DataTable | `src/renderer/src/components/ui/DataTable.tsx:6-12` columns, `:16-19` sort, `:21-29` props, `:40-44` toggle (new column → ascending), `:46-48` Enter-only open, `:85-96` rows. **No caller uses `onRowOpen` or `sortable` today** (grep), so the change is safe. | Add click open + `canOpen`. |
| Money | `src/renderer/src/features/dashboard/sections/Money.tsx:5-32` (`Money`, `ESTIMATED_RULE`), `plural` `:34-36` (used by `KpiRow.tsx:24`) | Projects needs it; conventions §1 forbid importing another feature's internals → move to `components/ui/Money.tsx`. |
| Same table on Overview | `features/dashboard/sections/SpendByProject.tsx:9-39` (DataTable + `Money` per row) | Same cost rendering, so the e2e text compare is exact. |
| Tooltip look | `components/ui/CertaintyMark.tsx:58-72` (focusable trigger, `aria-describedby`, `role="tooltip"`, hover + focus-within) | Extract as shared `Tooltip` (see §2.7, Q2). |
| Badge look | `components/ui/name-menu.tsx:171-180` `NewBadge` (dashed pill, native `title`); `features/sessions/detail/LabelRail.tsx:46` warn-soft "Edited" tag | Unknown/Unused badges copy NewBadge's shape in muted tokens; "partial" copies the Edited tag. |
| Other UI | `components/layout/PageHeader.tsx:13-33` (h1 `tabIndex=-1`, `actions`, `children` filter row); `components/ui/EmptyState.tsx:12-26`; `Banner`; `Button`; `BackButton.tsx:8-18`; `Panel` (`flush`) | Page frame, empty states, placeholder. |
| Formatters | `src/renderer/src/lib/format.ts`: `formatUsd:2`, `formatCount:16`, `formatTokens:21` (`abbreviate`), `formatPercent:38`, `NOT_AVAILABLE:46`, `formatDateTime:49`, `formatRelative:88`, `reasonText:101` | Add `formatChange`, `formatRating`. |
| Shared logic precedent | `src/shared/turn-filter.ts` (predicate shared by main and renderer) | `src/shared/projects.ts` `matchesProjectSearch` (PD14 needs the same rule in main in Phase 5). |
| Frontend test helpers | `tests/frontend/helpers/test-api.ts:39-74` factories (`sessionCard`, `sessionPage`), `:435-558` `installApi` (no `projects` stub yet); `@renderer/features/dashboard/test-data.ts:4` `fullDashboard` (range object to copy) | Add `projectRow`, `projectPage`, `projects.list` stub. |
| Frontend tests to update | `tests/frontend/components/ui/DataTable.test.tsx:13-53`; `tests/frontend/app/Shell.test.tsx:24-38` (**asserts Projects is absent at `:37`**, must flip), `:40-62` keep-state pattern; harness pattern `tests/frontend/features/sessions/Sessions.test.tsx:18-37` (`<main tabIndex={-1}>`) | |
| e2e support | `tests/e2e/support/index.ts` re-exports `env.ts` (`createEnv(prefix,{fixtures})`, `removeEnv`), `app.ts:10` `launchApp`, `:22` `grantConsentAndSetUp`, `data.ts:83-104` `writeAgedSession(dir,id,daysAgo,{cwd})` (fixture at 10:00 UTC; contains `SECRET_` 13×) | Seed two projects. |
| e2e patterns | `tests/e2e/sessions/sessions.spec.ts:26-57` (seed, launch, console-error capture, nav click by `navigation "Main"`), `tests/e2e/dashboard/dashboard.spec.ts:22-56` (All history radio, `SECRET_` check, `errors` empty) | Copy. |
| e2e lock | Only specified (`docs/workflow/Parallel_Features_Spec.md:23`, P3); no script exists. `npm run test:e2e` = `npm run build && playwright test`. | Run the one spec directly after a build; no lock. |

## 2. Components and hooks

### 2.1 `src/shared/projects.ts` (new)

```ts
/** The Projects search rule (PD14): name contains the trimmed text, ignoring case. Empty matches all. */
export function matchesProjectSearch(name: string, search: string): boolean
```

### 2.2 `app/nav.ts`, `app/ranges.ts`

- `Route` gains `'projects'`; `NAV_GROUPS` "See": Overview, Sessions, **Projects**.
- `ranges.ts`: `export function selectionKey(s: DashboardSelection): string` (moved from `useDashboard.ts:14-16`; `useDashboard` imports it).

### 2.3 `features/projects/useProjectsState.ts` (new, PD16)

```ts
export type ProjectSortKey =
  'name' | 'cost' | 'change' | 'tokens' | 'sessions' | 'activeDays' | 'lastActivity' | 'rating'
export interface ProjectSort { key: ProjectSortKey; direction: SortDirection }  // SortDirection from DataTable
export const DEFAULT_PROJECT_SORT: ProjectSort = { key: 'cost', direction: 'descending' }

export interface ProjectsStore {
  sort: ProjectSort
  search: string
  /** The project whose detail is open (by name, PD7); null shows the list. */
  openProject: string | null
  setSort: (sort: ProjectSort) => void
  setSearch: (search: string) => void
  openProjectByName: (name: string) => void
  closeProject: () => void
}
export function useProjectsState(): ProjectsStore
```

In memory only. The detail tab (PD16) is added in Phase 4 with the tabs (no unused state now). `setSort` accepts `DataTableSort` after narrowing `key` with an `isProjectSortKey` guard (unknown keys ignored).

### 2.4 `features/projects/useProjectList.ts` (new)

```ts
export interface ProjectListState {
  data: ProjectListPage | null   // last loaded; kept while the next loads and after a failure
  loading: boolean
  failed: boolean
  noConsent: boolean
  retry: () => void
}
export function useProjectList(range: DashboardSelection, refreshKey: number, enabled = true): ProjectListState
```

Key `${selectionKey(range)}:${refreshKey}:${attempt}`; calls `ipc.projects.list({ selection: range })`; `{ok:false}` → `noConsent`. Copy of `useSessionList` otherwise.

### 2.5 `features/projects/rows.ts` (new, pure)

```ts
export function filterProjects(rows: readonly ProjectRow[], search: string): ProjectRow[]   // matchesProjectSearch
export function sortProjects(rows: readonly ProjectRow[], sort: ProjectSort): ProjectRow[]
export function hasUsage(row: ProjectRow): boolean          // row.sessions !== null
export function isPartial(cost: ProjectCost): boolean       // microUsd !== null && reason !== undefined
```

Sort rule (renderer only re-orders, PD15). Each row gets a tier and a value:
- tier 0: has the value; tier 1: has usage but the value is null (cost `microUsd` null, change hidden, rating with no rated session); tier 2: no usage in range (and `lastActivity` null for that column).
- Tiers always ascend (missing values last in **both** directions); the value follows the direction; ties by name ascending (`localeCompare`, `sensitivity: 'base'`).
- Values: name (string compare), `cost.microUsd`, `change.value`, `tokens`, `sessions`, `activeDays`, `Date.parse(lastActivity)`, `rating.avg`.
- Default (cost, descending) reproduces main's order (Projects_Implementation §2).

### 2.6 `components/ui/DataTable.tsx` (changed)

New props: `canOpen?: (row: Row) => boolean` (default: all rows open when `onRowOpen` is set).

For an openable row (`onRowOpen && canOpen(row)`):
- `tabIndex=0`, `cursor-pointer hover:bg-accent-soft`, `data-openable` (for tests), plus a focus outline drawn inside the row (`focus-visible:-outline-offset-3`, base.css colour) so it is not clipped by the scroll container.
- **Click** opens, unless the click came from a real control inside the row (`closest('button, a, input, select, textarea, label')` that is inside the row and is not the row), or text is selected (`window.getSelection()?.toString()`), as in `SessionCard.tsx:58-64`. Focusable non-control spans (certainty and tooltip triggers) do **not** block the click.
- **Enter** opens only when the row itself has focus (`event.target === event.currentTarget`), so Enter on a nested button does not also open the row. Behaviour change from today (Enter anywhere in the row); no caller relies on it.

A non-openable row gets none of these. Sorting is unchanged.

### 2.7 `components/ui/Tooltip.tsx` (new, shared) and `CertaintyMark` (refactor)

```ts
export interface TooltipProps {
  /** The text shown on hover and keyboard focus. */
  tip: string
  children: ReactNode
  /** Tooltip edge; 'end' matches CertaintyMark (right-0). */
  align?: 'start' | 'end'
}
```

The trigger is a `span` with `tabIndex=0`, `cursor-help`, `aria-describedby`; the tip is `role="tooltip"` with CertaintyMark's exact classes (`CertaintyMark.tsx:64-70`). `CertaintyMark` with a `rule` renders through it, so there is one tooltip look. Existing CertaintyMark tests must stay green. (Q2.)

### 2.8 `components/ui/Money.tsx` (moved)

`Money` and `ESTIMATED_RULE` move from `features/dashboard/sections/Money.tsx` unchanged. The dashboard-only `plural(n, noun)` stays in the dashboard feature as `features/dashboard/sections/plural.ts` (Sessions has its own 3-argument `plural` in `features/sessions/detail/values.tsx:28`; merging them is out of scope). Update the imports (`SpendByModel.tsx:9`, `SpendByProject.tsx:7`, `KpiRow.tsx:4`) and delete the old file.

### 2.9 `lib/format.ts` (added)

- `formatChange(fraction: number): string` → `"▲ 23%"`, `"▼ 12%"` (whole percent, `Intl` percent, absolute value); rounds to 0 → `"0%"` with no arrow; below 1% but not 0 → `"▲ <1%"` / `"▼ <1%"`.
- `formatRating(avg: number): string` → one decimal, `"4.2"`.

### 2.10 `features/projects/ProjectList.tsx` (new)

```ts
export interface ProjectListProps {
  rows: readonly ProjectRow[]     // already filtered and sorted
  sort: ProjectSort
  onSortChange: (sort: DataTableSort) => void
  onOpen: (name: string) => void
  now: number                     // for "3 days ago"
}
```

`DataTable` inside `Panel flush`, caption "Projects in this period. Select a project to open it.", every column `sortable`, `getRowKey = name`.

| Column (key) | Header | Cell |
|---|---|---|
| `name` | Project | `<b>{name}</b>` + badge for `unknown`/`unused` |
| `cost` | Cost (numeric) | no usage → Dash; else `Money(microUsd, label, reason)`; when partial, a `PartialMark` after it |
| `change` | vs previous (numeric) | no usage → Dash; value → `Tooltip` around `formatChange(value)`, tip "Previous period: {formatUsd(previousMicroUsd)}"; hidden → `Tooltip` around "—" with the reason text |
| `tokens` | Tokens (numeric) | no usage → Dash; null → "Not available" + "Missing token counts" (muted); else `formatTokens(n, true)` with `title` = full figure |
| `sessions` | Sessions (numeric) | Dash or `formatCount` |
| `activeDays` | Active days (numeric) | Dash or `formatCount` |
| `lastActivity` | Last activity (numeric) | null → Dash "No activity yet"; else `formatRelative(iso, now)` with `title={formatDateTime(iso)}` (shown even without usage, OD3) |
| `rating` | Avg rating (numeric) | no usage → Dash; `avg` null → `Tooltip` "—", tip "None of the {of} sessions is rated"; else `Tooltip` "{formatRating(avg)} / 5", tip "{rated} of {of} sessions rated" |

Small local pieces (same file or `features/projects/cells.tsx`):
- `Dash({ why })`: `<span className="text-ink-muted"><span aria-hidden="true">—</span><span className="sr-only">{why}</span></span>`, default why "No usage in this period". Not focusable.
- `KindBadge({ kind })`: NewBadge's shape with muted tokens: `shrink-0 rounded-small border border-dashed border-ink-muted px-1.5 text-2xs font-semibold text-ink-muted ml-1.5`, word plus native `title` (as NewBadge).
- `PartialMark({ cost })`: `Tooltip` around the Edited-tag look (`rounded-small bg-warn-soft px-1.5 text-2xs font-semibold text-on-warn-soft`) with the word "partial" and the reason text (§3).

Change arrows use ink colour, not green or red (Q3).

### 2.11 `features/projects/Projects.tsx` (new) and `index.ts`

```ts
export interface ProjectsProps {
  store: ProjectsStore
  range: DashboardSelection
  /** Sets the shared range (Widen to All history). */
  onRangeChange: (range: DashboardSelection) => void
  /** Shell's PeriodControl, shared with the Overview (PD2). */
  period: ReactNode
  refreshKey: number
  now: number
  /** Page actions: the SyncButton. */
  actions?: ReactNode
  /** False until consent is granted: nothing is requested. */
  enabled: boolean
  /** The span main resolved, for the PeriodControl and the calendar's first day. */
  onRangeLoaded: (range: DashboardRangeInfo) => void
  onOpenSources: () => void
  onNoConsent?: () => void
}
```

Render order:
1. `openProject !== null` → `ProjectDetailPlaceholder` (§2.12).
2. `PageHeader` "Projects" / description / `actions` / children = `period`. `!enabled` → header only.
3. No data: noConsent banner, failed banner with Try again, or "Loading your projects" (`aria-busy`).
4. `!data.hasSessions` → `EmptyState` No sessions yet + "Open Sources & sync".
5. Else: search box row; none-in-range `Banner` when no row has usage; failed-refresh banner (data kept); table or no-match `EmptyState`; footnote.

Effects: `onRangeLoaded(data.range)` when fresh data arrives; `onNoConsent` on noConsent; focus `main h1` when `openProject` goes back to null (as Sessions `:81-87`).

`index.ts` exports `Projects` and `useProjectsState`.

**Export button: omitted** until Phase 5 (Q1).

### 2.12 `features/projects/ProjectDetailPlaceholder.tsx` (new, removed in Phase 4)

`BackButton to="Projects"` → `closeProject`; `PageHeader title={name}` with `period`; `Panel` + `EmptyState` (§3). Focus moves to its `h1` on open.

### 2.13 Shell (`app/Shell.tsx`)

- `const projects = useProjectsState()`; `navigate` also calls `projects.closeProject()` (dep list updated), so the sidebar item returns to the list, as Sessions does.
- `changeRange = useCallback((r) => { setRange(r); saveRange(r) }, [])`.
- `onRangeLoaded = useCallback((r: DashboardRangeInfo) => { setSpan(r); if (r.id === 'all' && r.fromIso) setEarliest(toYmd(new Date(r.fromIso))) }, [])`; `onLoaded = (d) => onRangeLoaded(d.range)`.
- `periodControl` element built once (the props at `:202-211` with `changeRange`) and used by Overview and Projects.
- In the non-Overview branch, after Sessions: `{route === 'projects' ? <Projects store={projects} range={range} onRangeChange={changeRange} period={periodControl} refreshKey={refreshKey} now={now} actions={syncButton} enabled={consent.granted} onRangeLoaded={onRangeLoaded} onOpenSources={() => navigate('sources-sync')} onNoConsent={onNoConsent} /> : null}`.

## 3. Copy

| Where | Text |
|---|---|
| Sidebar | Projects |
| Page header | **Projects** / "Where the money and time went on each project, and whether it was worth it." |
| Search box | `aria-label` "Search projects", placeholder "Search project name" |
| Loading | "Loading your projects" |
| No consent | Banner info: "Your projects are hidden until consent is granted." |
| Load failed (no data) | Banner error: "The projects could not be loaded. Choose Try again." + **Try again** |
| Refresh failed (data kept) | Banner error: "The latest figures could not be loaded. Choose Try again." + **Try again** |
| No sessions at all | EmptyState **No sessions yet**: "Projects appear here once Cognivo has read your Claude Code sessions, with the cost, tokens and activity of each." Action (secondary): **Open Sources & sync** |
| Sessions, none in range (range ≠ All history) | Banner info, lead **No usage in this period.** "Your projects have sessions, but none in the period you chose." Action: **Widen to All history** |
| None in range and range = All history | Banner info, lead **No usage recorded yet.** "Your sessions have no responses with usage." (no action) |
| Search matches nothing | EmptyState h3 **No project matches “{search}”**: "Change or clear the search to see your projects." Action **Clear search** |
| Footnote | "Cost per project equals Spend by project on the Overview for the same period. A project with no usage in the period shows dashes." |
| Dash (sr text) | "No usage in this period" |
| Last activity null | sr text "No activity yet" |
| Unknown badge | **Unknown folder**, title "Sessions whose working folder was not recorded." |
| Unused badge | **Unused**, title "Added in Settings → Labels. No session uses it yet." |
| Partial mark | **partial**; tip: unpriced → "Partial cost: {n} {response/responses} use a model with no price and are left out. The real cost is higher."; incomplete → "Partial cost: {n} {response/responses} are missing token counts and are left out."; both counts > 0 → the two sentences joined |
| Change shown | "▲ 23%" / "▼ 12%" / "0%"; tip "Previous period: $12.34" |
| Change hidden: `all_time` | tip "No earlier period to compare with All history." |
| Change hidden: `no_previous` | tip "The previous period has no cost to compare with." |
| Change hidden: `partial` | tip "Not compared, because a cost in this period or the previous one is partial or not available." |
| Rating | "4.2 / 5", tip "3 of 5 sessions rated"; none rated: "—", tip "None of the 5 sessions is rated" (1 → "The 1 session is not rated") |
| Detail placeholder | `← Back to Projects`; h1 = project name; EmptyState **Project detail is not built yet**: "This page will show the project's cost over time, breakdowns and sessions." |

## 4. Tests

### `tests/frontend/helpers/test-api.ts`
- `projectRow(extra)`: a `normal` row with usage (cost 12_340_000 complete, change +0.23 with previous 10_030_000, tokens 2_600_000, sessions 5, activeDays 3, lastActivity, rating `{avg: 4.2, rated: 3, of: 5}`).
- `projectPage(extra)`: `{ range: <copy of fullDashboard().range>, hasSessions: true, rows: [projectRow()] }`.
- `installApi`: `projects: { list: vi.fn().mockResolvedValue({ ok: true, data: projectPage() }) }`.

### `tests/frontend/features/projects/rows.test.ts` (new, pure)
- search: case-insensitive substring, trimmed, empty matches all.
- sort per key both directions; tier 1 and 2 rows last in both directions; tie by name; default reproduces main's order.

### `tests/frontend/lib/format.test.ts` (new)
- `formatChange`: up, down, 0 → "0%", tiny → "<1%"; `formatRating`.

### `tests/frontend/features/projects/Projects.test.tsx` (new; harness as `Sessions.test.tsx:18-37` with `useProjectsState` in `<main tabIndex={-1}>`)
| Scope item | Test |
|---|---|
| fetch + range | calls `projects.list({ selection })`; `onRangeLoaded` gets `data.range`; `enabled=false` requests nothing and shows only the header |
| default sort | rows in cost-desc order; Cost header `aria-sort="descending"` |
| every column sorts | click each header: order and `aria-sort` flip; missing values last both ways |
| search | typing filters ignoring case; no match → empty state; Clear search restores |
| badges | Unknown folder and Unused with their titles |
| dashes | a no-usage row shows "—" with sr text in cost/change/tokens/sessions/days/rating and still shows last activity; never "$0" or "0" |
| partial / missing cost | partial mark with the reason tooltip; null cost → "Not available" + "Unpriced model" |
| change | ▲/▼ text with "Previous period" tip; three hidden reasons show their tips |
| rating | "4.2 / 5" with "3 of 5 sessions rated"; none rated tip |
| empty states | `hasSessions:false` → No sessions yet, button calls `onOpenSources`; none in range → banner, Widen calls `onRangeChange({ range: 'all' })`; banner without button when range is `all` |
| errors | noConsent banner + `onNoConsent`; failure → Try again refetches |
| refetch after sync | rerender with `refreshKey + 1` → second `projects.list` call; old rows stay while loading |
| row opens placeholder | click and Enter open the placeholder with the name; Back returns with sort and search unchanged and focus on the list `h1` |

### `tests/frontend/components/ui/DataTable.test.tsx` (add)
- click on a cell opens the row; click on a nested `<button>` does not; Enter on a nested button does not.
- `canOpen` false: no `tabIndex`, click and Enter do nothing; openable rows only have `cursor-pointer`.
- keep the existing Enter test.

### `tests/frontend/components/ui/Tooltip.test.tsx` (new) + existing CertaintyMark tests
- trigger focusable, `aria-describedby` names the `role="tooltip"` text.

### `tests/frontend/app/Shell.test.tsx` (update)
- Replace `:37` with: Projects is in the See group right after Sessions (button order).
- Open Projects: h1 "Projects", 4 period radios, list loaded.
- Range shared: choose 7 days on Projects → Overview shows 7 days checked (and the reverse).
- State kept: sort by Tokens + search on Projects → Overview → Projects: same sort and search (last `projects.list` call has the range); an open placeholder is closed by the sidebar Projects item.

### `tests/e2e/projects/projects-list.spec.ts` (new)
- `createEnv('cognivo-e2e-projects-', { fixtures: false })`; `writeAgedSession` ×2 with `cwd: '/home/test/alpha'` (3 and 4 days ago) and ×1 with `cwd: '/home/test/beta'` (5 days ago). Days ≥ 3 so "Today" is empty in any time zone.
- Launch, `grantConsentAndSetUp`, wait for "Last synced".
- Overview: All history; read the alpha and beta cost text from the "Spend by project" table.
- Sidebar Projects: h1, All history still checked (shared range); rows alpha and beta, alpha first (higher cost), alpha sessions "2", beta "1"; each cost text equals Overview's.
- Click Today: none-in-range banner; Widen to All history → All history checked, rows back.
- Search "bet" → only beta; clear.
- Click alpha → placeholder h1 "alpha"; Back → list with search and sort kept.
- No console errors; body text has no `SECRET_`.
- No e2e lock exists; run `npm run build && npx playwright test tests/e2e/projects/projects-list.spec.ts`.

## 5. Docs

- `.claude/skills/frontend-design/references/components.md`: DataTable row (click opens too; nested controls and text selection do not; Enter only on the row; `canOpen`); add `Tooltip` and `Money` (now shared) rows; remove "plus `Money`" from the dashboard sections note.
- `.claude/skills/frontend-design/references/conventions.md` §9: allow `▲`/`▼` beside a percentage for a change against a previous period (always with the number; colour neutral), beside the existing sort arrows.
- `docs/features/Projects_Implementation.md`: status → Phase 2; new "§ List UI" (route, shared range, state in Shell, renderer-only sort and search rule with tiers, cells and their texts, empty states, refetch on sync, placeholder until Phase 4, no Export button yet); source map and tests rows.
- `PROGRESS.md`: phase row and any decisions (orchestrator).

## 6. Implementation steps

Each step ends with `npm run typecheck` passing. Run the tests it names.

- [x] 1. `src/shared/projects.ts` `matchesProjectSearch`; `app/ranges.ts` `selectionKey` and `useDashboard.ts` imports it. Typecheck; `Dashboard.test.tsx`.
- [x] 2. Move `Money`/`ESTIMATED_RULE` to `components/ui/Money.tsx`, `plural` to `dashboard/sections/plural.ts`; update dashboard imports; add `formatChange`, `formatRating` + `tests/frontend/lib/format.test.ts`. Typecheck; dashboard and format tests.
  - Deviation: the frontend vitest project only includes `tests/frontend/**/*.test.tsx`, so `.test.ts` files there never run (pre-existing: `tests/frontend/lib/dates.test.ts`, `tests/frontend/app/ranges.test.ts`). New pure tests are named `.test.tsx` (`lib/format.test.tsx`, `features/projects/rows.test.tsx`).
- [x] 3. `components/ui/Tooltip.tsx`; `CertaintyMark` uses it; `Tooltip.test.tsx`. Typecheck; CertaintyMark, Tooltip, Dashboard tests.
- [x] 4. `DataTable` click open, Enter on row only, `canOpen`, row styles; extend `DataTable.test.tsx`. Typecheck; DataTable tests.
- [x] 5. `features/projects/useProjectsState.ts`, `rows.ts` + `rows.test.ts`. Typecheck; rows tests.
- [x] 6. `features/projects/useProjectList.ts`. Typecheck.
- [x] 7. `test-api.ts`: `projectRow`, `projectPage`, `projects.list` stub. Typecheck.
- [x] 8. `ProjectList.tsx` (cells, badges, partial mark, change, rating, dashes). Typecheck.
- [x] 9. `Projects.tsx`, `ProjectDetailPlaceholder.tsx`, `index.ts`; `Projects.test.tsx`. Typecheck; Projects tests.
- [x] 10. `nav.ts` route + item; Shell wiring (`useProjectsState`, `changeRange`, `onRangeLoaded`, shared `periodControl`, `closeProject` on navigate, route render); update `Shell.test.tsx`. Typecheck; Shell tests.
- [x] 11. `npm run lint`, `npm run test` (all green); fix.
- [x] 12. e2e `tests/e2e/projects/projects-list.spec.ts`; `npm run build` then run it. Typecheck.
  - Result: `projects-list.spec.ts` passes (also re-run). `accessibility/keyboard.spec.ts` failed once on the consent-modal focus walk (`:38`, then `:85`), then passed twice unchanged: flaky, unrelated to DataTable (no table on those screens). `dashboard`, `sessions/sessions.spec.ts`, `settings` e2e pass. No e2e lock exists, so specs ran directly after `npm run build`.
- [x] 13. Docs (§5). `graphify update .`. Typecheck. Do not commit.

## 7. Open questions (each with the option taken)

| # | Question | Options | Recommendation |
|---|---|---|---|
| Q1 | Export button before Phase 5? | (a) omit; (b) render disabled | **(a) Omit.** A disabled button with no reason is noise and a dead tab stop; Phase 5 adds it with its behaviour and toast. |
| Q2 | How to show tooltips (change reason, rating "n of m", partial reason)? | (a) native `title`; (b) new shared `Tooltip` extracted from `CertaintyMark`, focusable trigger | **(b).** Keyboard users must reach the reason (spec §7.2 "the tooltip says why"); one look shared with CertaintyMark. Badges keep native `title` like `NewBadge`, since the word carries the meaning. Cost: up to ~4 extra tab stops per row (Estimated, partial, change, rating), same as Overview's per-row Estimated mark. |
| Q3 | Colour of ▲/▼? | (a) prototype red up / green down; (b) ink, arrow + number only | **(b).** Green/amber/red are reserved for health and status (SKILL §3, §10); a cost rise is not a health verdict. Arrow and number already carry the meaning. |
| Q4 | `Money` lives in `features/dashboard/sections`. | (a) import across features; (b) move to `components/ui` | **(b)** (conventions §1 forbid importing another feature's internals); register it in components.md. |
| Q5 | Where the search rule lives. | (a) renderer only; (b) `src/shared/projects.ts` | **(b)**, so Phase 5's export applies exactly the same rule in main (PD14), following `shared/turn-filter.ts`. |
| Q6 | Sort direction on first click of a new column? | (a) keep DataTable's ascending-first; (b) descending first for numeric columns | **(a)** Keep the shared rule; one click more for numbers, no change to other tables. |
| Q7 | Where missing values sort. | (a) last in both directions; (b) as smallest (prototype) | **(a)** Last in both directions (tiered: value, then usage-but-null, then no usage), so dashes never crowd the top of an ascending sort. |
| Q8 | Does the sidebar Projects item close an open project? | (a) yes, as Sessions; (b) keep it open | **(a)** Consistent with Sessions; sort, search and range are kept (PD16). |
| Q9 | Which page sets the PeriodControl span? | (a) each page reports its loaded `range` to Shell (`onRangeLoaded`); (b) Projects shows its own span | **(a)** One shared `span`/`earliest` in Shell, set by whichever page loaded last; the same selection resolves to the same span. |
| Q10 | Enter inside a row now only opens when the row itself is focused. | (a) accept; (b) keep "Enter anywhere" | **(a)** Prevents Enter on a nested button also opening the row; no current caller uses `onRowOpen`. |
| Q11 | Unknown badge word: the name is already "Unknown". | (a) "Unknown project" (prototype); (b) "Unknown folder" | **(b)** Says why without repeating the name. |
