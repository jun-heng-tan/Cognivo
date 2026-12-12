# Phase 1 plan: List backend + Overview on labels

Phase 1 of [Projects_Plan.md](../Projects_Plan.md) §3. Behaviour: [Projects_Spec.md](../Projects_Spec.md). Ledger: [PROGRESS.md](PROGRESS.md).

Status: **draft for review**, 2026-12-12. No code has been changed yet.

Scope: the `projects:list` contract, the list queries in `src/main/store/repositories/projects.ts`, `src/main/domains/projects/list.ts`, the IPC handler, the preload and the renderer `ipc.ts`. Overview's Spend by project switches to the Project label (PD1). No UI and no migration.

---

## 1. What exists today

### 1.1 Helpers and patterns to reuse

| Helper / pattern | Where | Use in Phase 1 |
|---|---|---|
| `parseDashboardRequest(input, {now, timeZone})` | `src/main/domains/dashboard/dashboard.ts:55` | Validates and clamps `selection` (custom range rules that need a clock). |
| `projectName(cwd)` (`'Unknown'` for null) | `dashboard.ts:75` | The folder fallback for sessions without a labels row, and the `Unknown` name. |
| `iso(ms)` | `dashboard.ts:81` (private) | ISO bounds. |
| `costReason({n, cost, unpriced, incomplete})` | `dashboard.ts:87` | Reason when a project's cost is null (PD5). Also used by `sessions/detail.ts:6`. |
| `Bounds`, `resolveBounds(db, selection, nowMs, tz)` | `dashboard.ts:100-141` (private) | `{fromMs, toMs, granularity}` for the range; `fromMs` null when nothing is rolled up. |
| `bucketKeys`, `buildBuckets` | `dashboard.ts:143-174` (private) | Not used by the list; moved with the others so Phase 3 can use them. |
| Range info object | `dashboard.ts:282` (inline) | `{ id, fromIso, toIso, granularity, timeZone }` = `DashboardRangeInfo`. |
| `localYmd`, `ymdKey`, `defaultTimeZone`, `HOUR_MS` | `src/main/domains/dashboard/time.ts:43,74,92,96` | Active days in local time (DST-safe via `Intl`). |
| `dashboardSelectionSchema` | `src/shared/contract/dashboard.schema.ts:10` | Inside `projectListRequestSchema`. |
| `DashboardRangeInfo`, `NullReason`, `CertaintyLabel` | `src/shared/contract/dashboard.ts:22`, `src/shared/contract/common.ts:1-5` | Contract fields. |
| `parseInput(schema, input)` | `src/shared/parse-input.ts:4` | Request parsing. |
| `granted(settings)` | `src/main/domains/settings/consent.ts:6` | Consent gate; checked **before** parsing (typed `no_consent`, never a throw), as in `getSessionList` (`src/main/domains/sessions/operations.ts:33-42`) and `getDashboard` (`dashboard.ts:309-320`). |
| `nameOptionRows(db, 'projects')` | `src/main/store/repositories/labels.ts:27` | Every project name with its labelled session count (for `unused`). |
| `unlabelledCwds(db)` | `src/main/store/repositories/session-list.ts:150` | Folders of sessions without a labels row (fallback names, and null-cwd `Unknown`). |
| Unlabelled fallback rule | `src/main/domains/sessions/queries.ts:49-61` | Sessions shows `projectName(cwd)` for a session without a labels row, and matches names ignoring case. Projects does the same. |
| IPC registrar pattern | `src/main/ipc/dashboard.ts:8-18`, `src/main/ipc/sessions.ts:23-46` | `registerXHandlers(handle, deps)`; `{ db: true }`, no `parse` (consent first). |
| Registration | `src/main/ipc/index.ts:142-178` (`registerIpc`) | One line after `registerDashboardHandlers` (line 160). |
| Contract slice pattern | `src/shared/contract/dashboard.ts:5-7,109-115`, `src/shared/contract/index.ts:15-41` | `xChannels` spread into `IPC_CHANNELS`, `XApi` extended by `Api`, `export type *`. |
| Preload | `src/preload/index.ts:4,19-21` (`const api: Api`) | Typed against `Api`, so a missing method fails typecheck. |
| Renderer ipc | `src/renderer/src/lib/ipc.ts:62-63,104-115` | Typed wrappers over `window.api`. |
| IPC tests | `tests/backend/ipc/register.test.ts:48-73` (`DB_CHANNELS`), `tests/shared/contract.test.ts:18` (channel count 47) | Both must list the new channel. |
| Schema/type agreement | `tests/shared/contract-schemas.test.ts:38-46` | Add `ProjectListRequest`. |
| Temp-SQLite test setup | `tests/backend/domains/dashboard/dashboard.test.ts:38-98` (`openStore`, `session()`, `hour()`), `tests/backend/store/repositories/labels.test.ts:9-18` | Copy for the new tests. |

### 1.2 How Overview's Spend by project works now

`getDashboardData` (`dashboard.ts:215-239`):

- `rollupCwds(db, {lo,hi})` (`src/main/store/repositories/rollups.ts:107`) gives distinct **non-null** cwds with usage; `headline.projects` = number of distinct `projectName(cwd)` among them (so `Unknown` is never counted).
- `costByCwd(db, {lo,hi})` (`rollups.ts:119`) sums `cost_micro_usd` (non-null rows only) per `sessions.cwd`, null cwd included. The domain folds them by `projectName(cwd)`, ranks by cost then name, keeps the top 8 (`TOP_PROJECTS`) and adds "Other". A project with only unpriced usage has no row.
- Both ignore `session_labels`, so a renamed or reassigned project still shows under its folder name. These two functions have no other callers.

### 1.3 How sessions link to labels

- `projects(project_id, name UNIQUE COLLATE NOCASE, kept)` (`src/main/store/schema.ts:288`), `session_labels(session_id PK → sessions ON DELETE CASCADE, project_id NOT NULL → projects RESTRICT, task_id, rating 1–5 or NULL, …)` (`schema.ts:342`), with `session_labels_project_id_idx`.
- A session has exactly one project when it has a labels row. `ensureDefaultLabels` (`src/main/domains/sessions/labels.ts:37`), run by `syncLabels` after every import and retention pass, creates the row with `idFor('projects', projectName(cwd))`.
- `pruneUnusedLabels` deletes names no session uses unless `kept = 1` (added in Settings → Labels). So a row in `projects` with no session is exactly an **unused** project (PD6).
- A session can lack a labels row: `unlabelledSessions` (`src/main/store/repositories/session-labels.ts:21`) skips a session whose cwd is null while its file is only partly read, and sessions imported before the next `syncLabels` have none yet. Sessions shows them under `projectName(cwd)`.

### 1.4 How Unknown / null-cwd sessions get their label

`projectName(null)` = `'Unknown'`. `ensureDefaultLabels` gives a null-cwd session the project `Unknown` (created on demand, ignoring case). If its file is still partly read it stays unlabelled; then the fallback gives `Unknown` too. A user can also name a project `Unknown` by hand; PD6 says it is the *Unknown* kind only when it has at least one session with a null cwd.

### 1.5 Reference: `../References/claude-usage` (MIT, Pawel Huryn)

`dashboard.py` returns per-session rows (project name, or `"unknown"` when missing) and aggregates per project and per project × branch on the client, with client-side sort and CSV per table. Ideas taken: one query grouped by project rather than per-project queries; missing project kept as a visible `unknown` row; the client sorts a small list (matches PD15). No code is copied.

---

## 2. Contract

### 2.1 `src/shared/contract/projects.schema.ts` (new)

```ts
import { z } from 'zod'
import { dashboardSelectionSchema } from './dashboard.schema'

/** projects:list. The range rules that need a clock run after this in parseDashboardRequest. */
export const projectListRequestSchema = z.object({ selection: dashboardSelectionSchema })
export type ProjectListRequest = z.output<typeof projectListRequestSchema>
```

### 2.2 `src/shared/contract/projects.ts` (new)

```ts
import type { CertaintyLabel, NullReason } from './common'
import type { DashboardRangeInfo } from './dashboard'
import type { ProjectListRequest } from './projects.schema'

export const projectsChannels = {
  projectsList: 'projects:list'
  // projects:detail (Phase 3) and projects:export (Phase 5) are added in their phases,
  // because register.test.ts requires every contract channel to be registered.
} as const

export type { ProjectListRequest }

/** 'unknown': named projectName(null) and has a session with no folder. 'unused': no sessions (kept in Labels). */
export type ProjectKind = 'normal' | 'unknown' | 'unused'

/** Why the change against the previous period is hidden. */
export type ProjectChangeReason = 'all_time' | 'no_previous' | 'partial'

/** Estimated cost at API list prices, summed from the usage rollup (integer micro-dollars). */
export interface ProjectCost {
  /** Priced and fallback messages only. Null when none is priced; never a silent 0. */
  microUsd: number | null
  label: CertaintyLabel // 'estimated'
  /** Set when microUsd is null (costReason), or when it is partial (unpriced first, then incomplete). */
  reason?: NullReason
  unpricedCount: number
  incompleteCount: number
}

export interface ProjectChange {
  /** (current − previous) / previous as a fraction (0.23 = +23%). Null when hidden. */
  value: number | null
  previousMicroUsd: number | null
  reason?: ProjectChangeReason
}

export interface ProjectRating {
  /** Mean of rated sessions only; null when none is rated. */
  avg: number | null
  rated: number
  /** Sessions with usage in the range. */
  of: number
}

/** One list row. Every usage field is null when the project has no usage in the range (dashes). */
export interface ProjectRow {
  name: string
  kind: ProjectKind
  cost: ProjectCost | null
  change: ProjectChange | null
  /** Input + output + cache read + cache write; null also when a token kind is unknown (see §8 Q5). */
  tokens: number | null
  sessions: number | null
  /** Local-time days (range.timeZone) with usage in the range. */
  activeDays: number | null
  /** Most recent usage of the project, whatever the range (ISO). Null when it never had usage. */
  lastActivity: string | null
  rating: ProjectRating | null
}

export interface ProjectListPage {
  range: DashboardRangeInfo
  /** False when no session is stored at all (empty state → Sources & sync). */
  hasSessions: boolean
  /** Sorted by cost (highest first, null last), then name. The renderer re-sorts. */
  rows: ProjectRow[]
}

export type ProjectListResult = { ok: true; data: ProjectListPage } | { ok: false; error: 'no_consent' }

export interface ProjectsApi {
  projects: {
    list: (request: ProjectListRequest) => Promise<ProjectListResult>
  }
}
```

Wiring in `src/shared/contract/index.ts`: import `projectsChannels, ProjectsApi`; spread `...projectsChannels` into `IPC_CHANNELS`; add `ProjectsApi` to `Api`; add `export type * from './projects'`. `src/shared/ipc-contract.ts` re-exports everything already.

---

## 3. Backend

### 3.1 Refactors (no behaviour change)

- **`src/main/domains/dashboard/range.ts` (new):** move `MAX_DAILY_SPAN_DAYS`, `iso`, `costReason`, `Bounds`, `resolveBounds`, `bucketKeys`, `buildBuckets` out of `dashboard.ts` and export them. Add:
  - `rangeInfo(selection, bounds, tz): DashboardRangeInfo` (the inline object at `dashboard.ts:282`), used by both pages.
  - `previousPeriod(b: Bounds): { lo: string; hi: string } | null`: null when `fromMs` is null or the range is All history (caller passes the selection id). Otherwise `len = toMs − fromMs + 1` (the range is inclusive at millisecond grain, see §8 Q1), `lo = iso(fromMs − len)`, `hi = iso(fromMs − 1)`. Rollup hours are attributed by `hour_start`, so the period is `[lo, fromMs)`.
  - `dashboard.ts` imports them; `sessions/detail.ts` imports `costReason` from `range.ts`.
- **`src/main/domains/projects/name.ts` (new):** move `projectName` here (plus `UNKNOWN_PROJECT = 'Unknown'`), so `domains/projects/usage.ts` and `dashboard.ts` do not import each other. Update the imports in `sessions/labels.ts:8`, `sessions/queries.ts:10`, `sessions/bulk-edit.ts:8`, `sessions/detail.ts:6` and `tests/backend/domains/dashboard/dashboard.test.ts:10`.

### 3.2 Repository: `src/main/store/repositories/projects.ts` (new)

Every grouping query uses one shared key, so all of them (and Overview) agree:

```sql
-- PROJECT_JOIN
FROM usage_rollup u
JOIN sessions s ON s.session_id = u.session_id
LEFT JOIN session_labels l ON l.session_id = u.session_id
LEFT JOIN projects p ON p.project_id = l.project_id
-- PROJECT_KEY (select list)         -- PROJECT_GROUP
p.name AS project,                     GROUP BY l.project_id,
CASE WHEN l.session_id IS NULL           CASE WHEN l.session_id IS NULL THEN s.cwd END
     THEN s.cwd END AS cwd
```

`project` is the label (null for an unlabelled session); `cwd` is set only for unlabelled sessions, for the `projectName` fallback in the domain. All values are bound (`@lo`, `@hi`); there is no string-built SQL except the shared constant fragments.

| Function | SQL shape | Params | Returns |
|---|---|---|---|
| `projectUsage(db, p)` | `SELECT PROJECT_KEY, COUNT(*) AS n, COUNT(DISTINCT u.session_id) AS sessions, SUM(u.cost_micro_usd) AS cost, COALESCE(SUM(u.unpriced_count),0) AS unpriced, COALESCE(SUM(u.incomplete_count),0) AS incomplete, SUM(u.input_tokens) AS ti, SUM(u.output_tokens) AS tout, SUM(u.cache_read_tokens) AS tcr, SUM(u.cache_creation_tokens) AS tcc PROJECT_JOIN WHERE u.hour_start >= @lo AND u.hour_start <= @hi PROJECT_GROUP` | `{lo, hi}` ISO | `ProjectUsageRow[]` `{project: string\|null; cwd: string\|null; n; sessions; cost: number\|null; unpriced; incomplete; ti\|tout\|tcr\|tcc: number\|null}` |
| `projectHours(db, p)` | `SELECT DISTINCT PROJECT_KEY, u.hour_start AS h PROJECT_JOIN WHERE <range>` | `{lo, hi}` | `{project, cwd, h: string}[]` |
| `projectRatings(db, p)` | `SELECT PROJECT_KEY, COUNT(*) AS of, COUNT(l.rating) AS rated, SUM(l.rating) AS ratingSum FROM (SELECT DISTINCT session_id FROM usage_rollup WHERE <range>) r JOIN sessions s ON s.session_id = r.session_id LEFT JOIN session_labels l ON l.session_id = r.session_id LEFT JOIN projects p ON p.project_id = l.project_id PROJECT_GROUP` (one row per session, so the counts are per session) | `{lo, hi}` | `{project, cwd, of: number, rated: number, ratingSum: number\|null}[]` (sum, not avg, so case-merged groups combine exactly) |
| `projectLastActivity(db)` | `SELECT PROJECT_KEY, MAX(COALESCE(s.ended_at, u.hour_start)) AS last PROJECT_JOIN PROJECT_GROUP` (no range) | none | `{project, cwd, last: string}[]` |
| `projectCatalog(db)` | `SELECT p.name, COUNT(l.session_id) AS sessions, COALESCE(MAX(s.cwd IS NULL), 0) AS nullCwd FROM projects p LEFT JOIN session_labels l ON l.project_id = p.project_id LEFT JOIN sessions s ON s.session_id = l.session_id GROUP BY p.project_id` | none | `{name: string; sessions: number; nullCwd: 0\|1}[]` |

Plus in `src/main/store/repositories/sessions.ts`: `anySessions(db): boolean` = `SELECT 1 FROM sessions LIMIT 1`.

Reused as is: `unlabelledCwds` (session-list.ts) for fallback names with no usage and for null-cwd `Unknown`. (`nameOptionRows` would give names and counts but not the null-cwd flag, so `projectCatalog` replaces it here.)

In `src/main/store/repositories/rollups.ts`: delete `rollupCwds` and `costByCwd` (no callers after §4).

### 3.3 Domain: `src/main/domains/projects/usage.ts` (new, shared by Overview and Projects)

- `nameOf(r: {project, cwd}): string` = `r.project ?? projectName(r.cwd)`.
- `foldByName<R, A>(rows, start(name) → A, add(acc, row))`: groups rows by `name.toLowerCase()`; the label spelling wins over a folder fallback spelling (matches Sessions, which compares names ignoring case). Returns `Map<lowerName, A>`.
- `addNullable(a, b)`: null + x = x; null + null = null (NULL stays "unknown", never 0).
- `usageByProject(db, p): Map<string, ProjectTotals>` where `ProjectTotals = { name, n, sessions, cost: number|null, unpriced, incomplete, ti, tout, tcr, tcc }` from `projectUsage`. This is **the** per-project figure; Overview and the list both call it, so list cost = Overview by construction.

### 3.4 Domain: `src/main/domains/projects/list.ts` (new)

```ts
export interface ProjectListOptions { now?: () => Date; timeZone?: string } // = DashboardOptions
export function parseProjectListRequest(input: unknown, opts?): ProjectListRequest | null
export function listProjects(db, selection: DashboardSelection, opts?): ProjectListPage
export function getProjectList(input: unknown, db, settings, opts?): ProjectListResult
```

- `parseProjectListRequest`: `parseInput(projectListRequestSchema, input)`, then `parseDashboardRequest(r.selection, opts)`; null if either fails.
- `getProjectList`: `if (!granted(settings)) return { ok:false, error:'no_consent' }`; parse; `null → throw new Error('Invalid projects request')` (fixed message, like `getDashboard`); `{ ok:true, data: listProjects(...) }`.
- `listProjects`:
  1. `tz`, `nowMs`, `bounds = resolveBounds(...)`, `p = {lo: fromIso ?? '', hi: toIso}` exactly as `getDashboardData` (`dashboard.ts:181-189`).
  2. `cur = usageByProject(db, p)`; `prevP = previousPeriod(bounds, selection)`; `prev = prevP ? usageByProject(db, prevP) : null`.
  3. Active days: `foldByName(projectHours(db, p))` into `Set<ymdKey(localYmd(Date.parse(h), tz))>`; size.
  4. Ratings: fold `projectRatings`; `avg = rated > 0 ? ratingSum / rated : null`.
  5. Last activity: fold `projectLastActivity` with max (ISO strings compare as text).
  6. Names: every `projectCatalog` row, plus `nameOf({project:null, cwd})` for each `unlabelledCwds` entry, plus every key of `cur` (all merged ignoring case; label spelling wins).
  7. Kind: `unused` when the catalog row has `sessions = 0` and no unlabelled fallback maps to the name; `unknown` when the lowercase name equals `'unknown'` and (catalog `nullCwd = 1` or `unlabelledCwds` contains null); otherwise `normal`.
  8. Row: if `cur` has no entry → all usage fields null, `lastActivity` from step 5 (§8 Q2). Otherwise:
     - `cost = { microUsd: t.cost, label:'estimated', unpricedCount, incompleteCount, reason }`, `reason = costReason(t) ?? partialReason(t)`, `partialReason` = `'unpriced'` if unpriced > 0, else `'incomplete'` if incomplete > 0, else none.
     - `change = changeOf(selection, t, prev?.get(key))`: `all_time` when `prev` is null (All history, or nothing rolled up); `partial` when either period has unpriced or incomplete > 0, or the current cost is null; `no_previous` when the previous cost is null or 0; otherwise `value = (cur − prev) / prev`. `previousMicroUsd` is the previous cost whenever a previous period exists (null for All history).
     - `tokens = ti, tout, tcr, tcc all non-null ? sum : null`.
     - `sessions = t.sessions`, `activeDays`, `rating = { avg, rated, of }`.
  9. Sort: cost desc, null cost last, rows with no usage after those, then name (`localeCompare`).
  10. `hasSessions = anySessions(db)`; `range = rangeInfo(selection, bounds, tz)`.

No text is read except project names (spec §3).

### 3.5 IPC: `src/main/ipc/projects.ts` (new)

```ts
export interface ProjectsIpcDeps { settings: SettingsStore; readDb: Database.Database }
export function registerProjectsHandlers(handle: Handle, deps: ProjectsIpcDeps): void {
  handle(IPC_CHANNELS.projectsList, { db: true }, (input: unknown) =>
    getProjectList(input, deps.readDb, deps.settings))
}
```

No `parse` option (consent first, see `guard.ts:13-17`). Registered in `registerIpc` (`ipc/index.ts`) right after `registerDashboardHandlers`: `registerProjectsHandlers(handle, { settings, readDb })`. `showSaveDialog` is added to the deps in Phase 5.

### 3.6 Preload and renderer

- `src/preload/index.ts`: `projects: { list: (request) => ipcRenderer.invoke(IPC_CHANNELS.projectsList, request) }`.
- `src/renderer/src/lib/ipc.ts`: `projects: { list: (request: ProjectListRequest): Promise<ProjectListResult> => window.api.projects.list(request) }` with the type imports.
- `tests/frontend/helpers/test-api.ts` is untyped (`as unknown`), so its `projects` stub waits for Phase 2.

---

## 4. Overview switch to labels (PD1)

In `getDashboardData` (`dashboard.ts:215-239`):

- Replace the `rollupCwds` / `costByCwd` loops with `const usage = usageByProject(db, p)`.
- `headline.projects.value = usage.size` (distinct project names with usage in the range).
- `byProject`: entries of `usage` with `cost !== null`, `[name, cost]`, then the same ranking, top 8, "Other" and share code as today.

Behaviour changes (mention in the PR and in `Usage_Rollup_Implementation.md`):

1. A renamed project, or a session moved to another project in Sessions, now shows under its label.
2. Two folders with the same label are one row; one folder whose sessions carry different labels splits.
3. `headline.projects` now counts `Unknown` and projects whose usage is all unpriced (both were left out before).
4. Unlabelled sessions still use the folder name, so existing figures stay the same until a label changes.

Tests that change in `tests/backend/domains/dashboard/dashboard.test.ts`:

- Import `projectName` from `domains/projects/name` (`:10`).
- Existing cases (`scopes … projects` `:219`, `top 8 plus Other` `:405`) insert no labels rows, so they cover the fallback and keep passing unchanged.
- New cases in `describe('projects')`: label grouping (two folders, one label → one row with summed cost); rename (`UPDATE projects SET name`) shows the new name; a session moved to another project counts there; labelled and unlabelled spellings that differ only in case merge into one row with the label spelling; `headline.projects` counts `Unknown` and an unpriced-only project; a project with only unpriced usage has no `byProject` row.

---

## 5. Tests (mapped to plan Phase 1)

### 5.1 `tests/backend/store/repositories/projects.test.ts` (new, temp SQLite via `openStore`)

- **totals per label:** `projectUsage` gives one row per `project_id` with summed cost, tokens, unpriced, incomplete and distinct sessions; rows outside `[lo, hi]` are left out; `hour_start = hi` is included.
- **NULL stays NULL:** a group whose rows all have NULL cost or NULL input tokens returns NULL, not 0.
- **unlabelled fallback:** a session without a labels row comes back with `project = null` and its `cwd`; two unlabelled cwds are two rows; null cwd is one row.
- **renamed project:** after `UPDATE projects SET name`, every query returns the new name.
- **hours:** `projectHours` returns each `(project, hour)` once, even with two models or two sessions in that hour.
- **ratings:** `projectRatings` counts per session (not per rollup row): `of`, `rated`, `ratingSum`; unrated sessions add to `of` only.
- **last activity:** `projectLastActivity` ignores the range and prefers `sessions.ended_at`, falling back to `hour_start`.
- **unused:** `projectCatalog` returns a `kept = 1` project with `sessions = 0`.
- **unknown:** `projectCatalog.nullCwd = 1` for a project with a null-cwd session, 0 otherwise.
- `anySessions` false on an empty database, true after one insert.

### 5.2 `tests/backend/domains/projects/list.test.ts` (new)

Fixture helpers copied from `dashboard.test.ts` (`session`, `hour`) plus `label(sessionId, project, {rating})` and `kept(name)`. `NOW = 2026-10-31T20:00Z`, `LA`.

- **previous period per preset:** for `today`, `7d`, `30d` and a custom range, usage just inside the previous period counts in `previousMicroUsd` and usage one hour before it does not; usage in the current range does not count as previous. `today`: previous = `[2026-10-30T17:59:59.999Z, 2026-10-31T07:00Z)`. Custom `2026-10-20..22`: previous = `[2026-10-17T07:00Z, 2026-10-20T07:00Z)` (exactly three local days).
- **All history:** `change = { value: null, previousMicroUsd: null, reason: 'all_time' }`.
- **change value:** 125 vs 100 → `0.25`; 75 vs 100 → `-0.25`.
- **hidden-change reasons (PD4):** previous has no usage → `no_previous`; previous cost 0 → `no_previous`; previous has an unpriced message → `partial`; current has an incomplete message → `partial`; current cost null (unpriced only) → `partial`.
- **partial and missing cost (PD5):** priced + unpriced → `microUsd` set, `reason: 'unpriced'`, `unpricedCount: 1`; incomplete only → `microUsd: null`, `reason: 'incomplete'`; rows never priced → `pricing_unavailable`; never a 0.
- **dashes for no usage:** a project with sessions but no usage in the range has `cost`, `change`, `tokens`, `sessions`, `activeDays`, `rating` all null and `lastActivity` set from earlier usage.
- **kinds:** `kept = 1` with no sessions → `unused`, all fields null, `lastActivity: null`; a labelled null-cwd session → `Unknown` row with `kind: 'unknown'`; an unlabelled null-cwd session → `unknown`; a project the user named `Unknown` with only real folders → `normal`.
- **active days across DST:** Los Angeles, hours `2026-11-01T06:00Z` (Oct 31 23:00 PDT), `2026-11-01T07:00Z` (Nov 1 00:00 PDT) and `2026-11-02T07:00Z` (Nov 1 23:00 PST) → 2 days; adding `2026-11-02T08:00Z` (Nov 2 00:00 PST) → 3. Kolkata: `18:00Z` and `19:00Z` are two local days.
- **tokens:** sum of the four kinds; null when a kind is null for the whole project.
- **rating:** mean of rated sessions only; `{ avg: null, rated: 0, of: 2 }` when none is rated.
- **list cost = Overview `byProject`:** a fixture of five projects (labelled, renamed, unlabelled, unpriced-only, null cwd) for `7d`, `30d`, `all` and a custom range: for every `byProject` entry, the list row with that name has the same `microUsd`; list rows with null cost have no `byProject` entry; list `sessions` totals equal `headline.sessions`.
- **case merge:** labelled `Proj-A` and an unlabelled folder `proj-a` are one row named `Proj-A`.
- **sorting:** cost desc, null cost next, no-usage rows last, then name.
- **hasSessions:** false on an empty database (rows hold only kept projects), true otherwise.
- **range:** `range` equals Overview's `range` for the same selection.
- **consent gate:** `getProjectList` returns `{ ok:false, error:'no_consent' }` in each non-granted consent state, even for garbage input; data only when granted.
- **validation:** when granted, garbage input (`undefined`, `{}`, `{selection:{range:'90d'}}`, a custom `from` after today, `from > to`) throws `Invalid projects request`; a custom `to` after today is clamped.

### 5.3 `tests/backend/domains/dashboard/dashboard.test.ts`

As in §4.

### 5.4 IPC and contract

- `tests/backend/ipc/register.test.ts`: add `IPC_CHANNELS.projectsList` to `DB_CHANNELS`. The existing cases then prove it is registered once, refuses an untrusted sender and rejects during a reset.
- `tests/shared/contract.test.ts:18`: channel count 47 → 48.
- `tests/shared/contract-schemas.test.ts`: `expectTypeOf<ProjectListRequest>().toEqualTypeOf<z.input<typeof projectListRequestSchema>>()`; schema cases (missing `selection`, bad range, `from > to` rejected; extra keys stripped).

---

## 6. Docs

- **`docs/features/Usage_Rollup_Implementation.md`:** §1 last bullet and §5 "spend by project": grouped by the session's Project label (`session_labels → projects`), unlabelled sessions by folder name, through `projectUsage` in `repositories/projects.ts`, shared with the Projects list. Add "Projects list" to §5's consumers. Note the four behaviour changes of §4. Source map: add `src/main/store/repositories/projects.ts`, `src/main/domains/projects/usage.ts`, `src/main/domains/dashboard/range.ts`.
- **`docs/features/Projects_Implementation.md` (new):** header in the style of `Derived_Cost_Implementation.md` (scope, "code wins"). Sections: 1 Summary; 2 Contract (`projects:list` request and result, error codes, the consent-first rule); 3 List metrics table (cost and reasons, change and its three hidden reasons, previous-period formula with the `+1 ms` rule, tokens, sessions, active days in local time, last activity, rating, kinds `unknown`/`unused`, the unlabelled fallback and case merge, sort order); 4 Equality with Overview (one shared query); 5 Source map; 6 Tests. Sections for detail, UI and CSV are left as "Phase 3/4/5".
- **Spec:** no change in Phase 1 (Phase 6 does the spec edits). If §8 Q2 (last activity with dashes) is accepted, record it in the implementation doc only.

---

## 7. Implementation steps

Each step ends with `npm run typecheck` passing. Tick a box as soon as the step is done.

- [x] **1. Range helpers.** Create `src/main/domains/dashboard/range.ts` with `MAX_DAILY_SPAN_DAYS`, `iso`, `costReason`, `Bounds`, `resolveBounds`, `bucketKeys`, `buildBuckets` and `rangeInfo` moved from `dashboard.ts`; `dashboard.ts` imports them (and uses `rangeInfo`); `sessions/detail.ts` imports `costReason` from `range.ts`. Run `npm run typecheck` and `npx vitest run tests/backend/domains/dashboard tests/backend/domains/sessions`.
- [x] **2. Project name.** Create `src/main/domains/projects/name.ts` with `projectName` and `UNKNOWN_PROJECT`; delete it from `dashboard.ts`; update the imports in `sessions/labels.ts`, `sessions/queries.ts`, `sessions/bulk-edit.ts`, `sessions/detail.ts`, `dashboard.ts` and `dashboard.test.ts`. Typecheck and the same tests.
- [x] **3. Repository.** Create `src/main/store/repositories/projects.ts` (`projectUsage`, `projectHours`, `projectRatings`, `projectLastActivity`, `projectCatalog` and the shared fragments) and `anySessions` in `repositories/sessions.ts`. Write `tests/backend/store/repositories/projects.test.ts` (§5.1) and make it pass.
- [x] **4. Shared usage + Overview on labels.** Create `src/main/domains/projects/usage.ts` (`nameOf`, `foldByName`, `addNullable`, `usageByProject`). Switch `getDashboardData` to it (§4); delete `rollupCwds` and `costByCwd` from `rollups.ts`. Add the label cases to `dashboard.test.ts`; all dashboard tests pass.
- [x] **5. Contract types.** Create `src/shared/contract/projects.schema.ts` and `projects.ts` (§2) with `projectsChannels` and `ProjectsApi` defined but **not yet** spread into `IPC_CHANNELS` / `Api` (so the preload still typechecks). Add the type-agreement and schema cases to `tests/shared/contract-schemas.test.ts`.
- [x] **6. Previous period.** Add `previousPeriod` to `range.ts`, with unit cases in `list.test.ts` (or a small `range.test.ts`) for each preset and a custom range.
  - Note: `previousPeriod(selection, bounds)` takes the selection as its first argument (to detect All history); its cases live in a new `tests/backend/domains/dashboard/range.test.ts`.
- [x] **7. List domain.** Create `src/main/domains/projects/list.ts` (`parseProjectListRequest`, `listProjects`, `getProjectList`, `changeOf`, `partialReason`). Write `tests/backend/domains/projects/list.test.ts` (§5.2) and make it pass.
- [x] **8. Wire the channel end to end.** In one step (typecheck needs all of them together): spread `projectsChannels` into `IPC_CHANNELS`, extend `Api` with `ProjectsApi`, `export type * from './projects'` in `contract/index.ts`; create `src/main/ipc/projects.ts`; register it in `ipc/index.ts`; add `projects.list` to `src/preload/index.ts` and `src/renderer/src/lib/ipc.ts`; update `register.test.ts` (`DB_CHANNELS`) and `contract.test.ts` (48).
- [x] **9. Docs.** Update `Usage_Rollup_Implementation.md` and create `Projects_Implementation.md` (§6).
- [x] **10. Verify.** `npm run typecheck`, `npm run lint`, `npm run test`; `graphify update .`; grep that no `prepare(` appears under `src/main/domains/projects/`. Report the results to the orchestrator (no commit).
  - Result: typecheck pass; lint pass after `prettier --write` on 5 new files; `npm run test` 114 files / 1183 tests pass; `graphify update .` done; no `prepare(` under `domains/projects/`.

---

## 8. Open questions (with recommendations)

1. **Previous-period length.** PD4 says `[lo − (hi − lo), lo)`. For a custom range `hi` is the last millisecond of the end day, so `hi − lo` is one millisecond short and the first hour of the previous period (its `hour_start` equals `lo − N days`) would be dropped. **Recommend** `len = hi − lo + 1` (treat `hi` as inclusive). For presets, where `hi = now`, the difference is one millisecond and changes nothing.
2. **Last activity for a project with no usage in the range.** Plan §2.1 says every field is null with no usage; spec §4 says last activity is "whatever the range". **Recommend** keep `lastActivity` (range-independent) and null only for a project that never had usage, so "no usage this week, last active 3 Nov" reads correctly. All other fields are null (dashes).
3. **Source of last activity.** The rollup only has the hour. **Recommend** `MAX(COALESCE(sessions.ended_at, hour_start))` over sessions that have usage, so the time is exact and matches the Sessions list; it never counts a session without usage.
4. **Unlabelled sessions.** Not mentioned by PD1. **Recommend** the same fallback as Sessions (`projectName(cwd)`, names merged ignoring case, label spelling wins), so Overview figures do not change for sessions whose labels row is not created yet and the list matches Sessions' project filter.
5. **Tokens when one kind is unknown.** **Recommend** null when any of the four kind totals is null, the same rule as Sessions' total tokens (`session-list.ts:5`, `+` of four columns). A project where only cache counts are missing then shows a dash rather than an understated total. The alternative (sum of known kinds) would hide that it is incomplete.
6. **Change when the current cost is null.** Spec §7.2 lists only "previous has no cost" and "either partial". **Recommend** treat a null current cost (unpriced or incomplete only, or never priced) as `partial`. Reason order: `all_time` → `partial` → `no_previous`.
7. **Change value unit.** **Recommend** a fraction (`0.23`); the renderer formats "▲ 23%".
8. **Overview headline "Projects" count.** It now counts `Unknown` and unpriced-only projects. **Recommend** accept (it then equals the number of list rows with usage). Mention in the PR.
9. **Channels in Phase 1.** Plan §2.1 lists three channels. **Recommend** only `projects:list` now; `register.test.ts` requires every contract channel to be registered, so `projects:detail` and `projects:export` join with their handlers in Phases 3 and 5.
10. **Rating denominator.** **Recommend** `of` = sessions with usage in the range (the same sessions as the Sessions column), not all of the project's sessions.
11. **Previous period across DST in a custom range.** The period is the same length in milliseconds, so after a DST change it is not whole local days (for `2026-11-01..02` in Los Angeles the previous period starts at Oct 29 23:00 PDT). **Recommend** accept (spec §2 defines it by length) and note it in the implementation doc.
12. **Performance of `projectHours` for All history.** It returns one row per project × active hour (tens of thousands at most). **Recommend** accept for Phase 1 and add a perf case later if the list exceeds about 200 ms on a large fixture. There is no time-zone conversion in SQLite to push it down.
