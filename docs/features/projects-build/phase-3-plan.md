# Phase 3 plan: Projects detail backend

Scope: [Projects_Plan.md](../Projects_Plan.md) §3 Phase 3 (PD3, PD5, PD7, PD9–PD13, §4 skill-attribution risk) on top of Phase 1 (`projects:list`) and Phase 2 (list UI). Binding orchestrator decisions: OD1–OD21 in [PROGRESS.md](PROGRESS.md). Spec: [Projects_Spec.md](../Projects_Spec.md) §5, §6, §7. Prototype `prototype/projects_page.html` lines 326–420 show what each section displays; where it differs, the plan decisions win.

Deliverable: channel `projects:detail` (contract, schema, domain, repository queries, handler, preload, renderer `ipc.ts`) that returns every figure of spec §5. No UI (Phase 4), no CSV (Phase 5), no migration, nothing stored.

Status: **implemented** (2026-12-12). All steps done; see the notes under steps 4, 5+6 and 11.

## 1. What exists (reused)

### 1.1 Phase 1 project key and figures

| Thing | Where | Use in Phase 3 |
|---|---|---|
| Key fragments | `src/main/store/repositories/projects.ts:8` `KEY` (label, else cwd of an unlabelled session), `:9` `LABEL_JOIN`, `:12` `GROUP`, `:13` `IN_RANGE` | New queries select the same `KEY`, so a session's project is decided exactly as on the list. |
| Last activity | `projects.ts:88` `projectLastActivity` (`MAX(COALESCE(s.ended_at, u.hour_start))`, OD4) | Add a `first` column (`MIN(COALESCE(s.started_at, u.hour_start))`); the list ignores it. |
| Catalog | `projects.ts:104` `projectCatalog`; `session-list.ts:150` `unlabelledCwds` | Existence check (PD7) and `kind`, via the index extracted from `list.ts`. |
| Name and merge | `src/main/domains/projects/usage.ts:9` `nameOf`, `:12` `addNullable`, `:19` `foldByName`, `:40` `ProjectTotals`, `:56` `usageByProject` | The detail filters sessions with `nameOf(r).toLowerCase() === key`, the same key `foldByName` uses, so the detail is the same set of sessions as the list row and the Overview. |
| List figures | `src/main/domains/projects/list.ts:44` `parseProjectListRequest`, `:55` `partialReason`, `:58` `costOf`, `:69` `isPartial`, `:76` `changeOf`, `:91` `tokensOf`, `:145-159` the name index (`names`, `note`), `:163-168` kind rule | Move `costOf`/`changeOf`/`tokensOf`/`isPartial`/`partialReason` and the name index + kind rule to `usage.ts` (exported) so list and detail share them. No behaviour change. |
| Project name | `src/main/domains/projects/name.ts:2` `UNKNOWN_PROJECT`, `:5` `projectName` | Unchanged. |
| Range helpers | `src/main/domains/dashboard/range.ts:20` `iso`, `:26` `costReason`, `:45` `resolveBounds`, `:83` `rangeInfo`, `:97` `bucketKeys`, `:110` `buildBuckets`, `:135` `previousPeriod` | Bounds, buckets (PD3: hour for Today / one-day custom, day up to 120 days, week beyond), previous period (OD2, OD11), reasons. |
| Time | `src/main/domains/dashboard/time.ts:43` `localYmd`, `:74` `ymdKey`, `:92` `defaultTimeZone`, `:96` `HOUR_MS` | Active days, started-in-range checks. |
| Dashboard parse | `src/main/domains/dashboard/dashboard.ts:40` `parseDashboardRequest` | Custom range validation (from after today rejected, to clamped). |
| Error rate | `src/main/store/repositories/activity.ts:116` `toolErrorCounts(db, {lo,hi})`; Overview KPI at `dashboard.ts:156-169` | PD11: same rule (`is_error IS NOT NULL`, `occurred_at` in `[lo,hi]`), limited to the project's sessions by an optional third argument. |
| Rollup hour rule | `src/analysis-engine/usage-rollup.ts:38` `hourOf` (private), `:72-76` buckets by `hourOf(occurred_at)` | Export `hourOf` so per-response figures (skills, subagents) use the rollup's own hour rule: a response is in range when `lo <= hourOf(occurred_at) <= hi`, exactly like its rollup row. |
| Contract | `src/shared/contract/projects.ts:7-9` channels, `:20` `ProjectCost`, `:32` `ProjectChange`, `:41` `ProjectRating`, `:77` `ProjectsApi`; `projects.schema.ts:5`; `dashboard.ts:22` `DashboardRangeInfo`; `common.ts:4` `NullReason`, `:8` `Figure` | Extend. |
| IPC | `src/main/ipc/projects.ts:14` `registerProjectsHandlers`; `src/main/ipc/index.ts:162`; `src/preload/index.ts:22-24`; `src/renderer/src/lib/ipc.ts:66-69`; `src/shared/contract/index.ts:11,28,44,61` | Add `detail`. |
| Labels | `src/main/store/repositories/labels.ts:77` `taskTypeNamesFor`, `:86` `tagNamesFor` (IN list, alphabetical); `LABEL_LIMITS` `src/shared/labels.ts:2` | Task types and tags per in-range session. |

### 1.2 How Sessions computes the figures we reuse

- **Skill attribution** (`src/main/domains/sessions/summary.ts:233-237`): `attributeSkills(responses → {messageId, agentId, skill}, runs → {agentId, toolUseId}, Map(tool_use_id → message_id))` (`src/analysis-engine/skill-attribution.ts:20`). Main-thread responses keep their own `skill`; a subagent response inherits the skill of the response that made the Agent call that started its run, following nested runs, else its own. **It needs the whole session**: the parent response of a run may lie outside the range, so the detail attributes over all responses of a session and only then keeps the in-range ones.
- **Skill rows** (`summary.ts:47-84` `skillRows`): responses grouped by attributed skill; called names `tool_events.skill_name` mapped through `matchCalledSkills(calls, attributedNames)` (`skill-attribution.ts:67`, merges `plugin:name` into `name` unless ambiguous); `calls` = matched call count; cost = `costFigure(rows)` (`figures.ts:61`) or `{value:null, reason:'no_responses'}` when a called skill has no attributed response.
- **Subagents** (`summary.ts:86-112` `subagentRows`): one row per `subagent_runs.agent_id` with `agent_type`; responses grouped by `agent_id`.
- **Error counts**: Sessions' cached `session_metrics.error_count` comes from `recomputeSessionMetrics` (`src/analysis-engine/session-metrics.ts`, `COUNT(is_error)` / `SUM(is_error)` over `tool_events`); `erroredFigure` (`figures.ts:81`) and `isErrored` (`figures.ts:109`, rejected calls excluded) are per-session. The Overview KPI uses `toolErrorCounts` (rejected calls count if `is_error = 1`). PD11 says "as on the Overview KPI", so the detail follows `toolErrorCounts`.
- **Lines changed and API duration**: stored per session on `sessions.measured_lines_added`, `measured_lines_removed`, `measured_api_duration_ms` (read by `sessionDetailRow`, `src/main/store/repositories/sessions.ts:50-73`, shown as `linesAdded`/`linesRemoved`/`apiMs` in `sessions/detail.ts:129-131`). Whole-session cost is `session_metrics.cost_micro_usd`.
- **Per-session readers** (`activity.ts:18` `sessionToolEvents`, `:34` `sessionSubagentRuns`; `api-messages.ts:41` `sessionResponses`; loaded together by `loadSessionFacts`, `sessions/calls.ts:19`). They read one session each; the detail needs many, so §3 adds batched siblings that share their column lists and row types (plan §4 risk).
- **Figure helpers**: `costFigure` (`figures.ts:61`), `tokensFigure` (`:67`), `group` (`:89`), `distinct` (`:104`), type `Response` (`:7`).

### 1.3 Rules this phase must keep

- All SQL in `src/main/store/repositories/` (memory rule); domains are logic only.
- Reads use the read connection (`readDb`); handler registered with `{ db: true }`.
- NULL is "not available", never 0. Cost reliability per PD5: `ProjectCost` with `costReason`/partial reasons everywhere.
- No conversation text (spec §3). Titles (user override, else Claude Code's ai-title, as in Sessions) and project/task/type/tag/skill/model/agent-type names are allowed. No `cwd` path, git branch, rating note, file hash or tool input leaves main.

## 2. Contract

### 2.1 `src/shared/contract/projects.schema.ts`

```ts
/** projects:detail. The project is matched by name ignoring case (PD7). */
export const projectDetailRequestSchema = z.object({
  selection: dashboardSelectionSchema,
  project: z.string().min(1).max(1000) // folder fallback names are not limited to LABEL_LIMITS.name
})
export type ProjectDetailRequest = z.output<typeof projectDetailRequestSchema>
```

### 2.2 `src/shared/contract/projects.ts` (additions)

```ts
export const projectsChannels = {
  projectsList: 'projects:list',
  projectsDetail: 'projects:detail'
} as const

export type { ProjectDetailRequest }

/** Token sums by kind; a kind is null when no row has it. total is null when any kind is null (OD6). */
export interface ProjectTokens {
  input: number | null
  output: number | null
  cacheRead: number | null
  cacheWrite: number | null
  total: number | null
}

/** PD11: errored ÷ tool calls with a known outcome, in the range, this project only. */
export interface ProjectErrorRate {
  /** 0 to 1; null when there is no call with a known outcome. */
  value: number | null
  toolCalls: number
  errored: number
  reason?: 'no_tool_calls'
}

/** PD12: cost per unit over sessions started in the range that have both the cost and the measure. */
export interface ProjectUnitCost {
  /** Integer micro-dollars per active hour / per 100 lines; null when the measure is missing or sums to 0. */
  microUsd: number | null
  /** Sessions counted. */
  sessions: number
  reason?: 'no_measure'
}

export interface ProjectHeadline {
  cost: ProjectCost
  change: ProjectChange
  tokens: ProjectTokens
  /** Sessions with usage in the range. */
  sessions: number
  /** Local days (range.timeZone) with usage in the range. */
  activeDays: number
  /** cost.microUsd ÷ sessions, rounded; null when cost is null. Partial when cost is partial. */
  avgCostPerSession: number | null
  rating: ProjectRating
  errorRate: ProjectErrorRate
  /** cache read ÷ (input + cache read + cache write); null when one of them is null or the sum is 0. */
  cacheHitRate: number | null
  costPerActiveHour: ProjectUnitCost
  costPer100Lines: ProjectUnitCost
}

/** One cost bucket (hour, local day or local week start), split by model. */
export interface ProjectCostBucket {
  bucketStart: string
  /** Priced cost in the bucket; null when nothing in it is priced (as Overview points). */
  microUsd: number | null
  /** Aligned with ProjectDetail.costSeries.models; null when that model has no priced cost here. */
  byModel: (number | null)[]
}

export interface ProjectModelRow {
  /** Normalized model id, or 'unknown'. */
  model: string
  cost: ProjectCost
  /** Share of the project's priced cost, 0 to 1; null when either is null or the total is 0. */
  share: number | null
  tokens: ProjectTokens
  cacheHitRate: number | null
  /** cost.microUsd × 1e6 ÷ tokens.total (micro-dollars per million tokens); null when either is null or tokens 0. */
  microUsdPerMTokens: number | null
}

/** A task, task type or tag row. name null is the "None" row. */
export interface ProjectBreakdownRow {
  name: string | null
  sessions: number
  /** In-range rollup cost of those sessions (PD10). */
  cost: ProjectCost
  tokens: number | null
  rating: ProjectRating
}

/** A session of the project with its in-range figures (PD10). No conversation text. */
export interface ProjectSessionRow {
  sessionId: string
  /** The user's title, else Claude Code's ai-title (as SessionCard.title). */
  title: string | null
  startedAt: string | null
  task: string | null
  taskTypes: string[]
  tags: string[]
  rating: number | null
  cost: ProjectCost
  tokens: number | null
}

export interface ProjectSkillRow {
  skill: string
  /** Skill tool calls in the range, merged with matchCalledSkills per session. */
  uses: number
  /** Sessions in the range that used or were attributed the skill. */
  sessions: number
  /** Attributed cost of in-range responses (Sessions §7.5); null with 'no_responses' when none is attributed. */
  cost: Figure<number>
}

export interface ProjectSubagentRow {
  /** agent_type; null when unknown. */
  type: string | null
  /** Runs with at least one response in the range. */
  runs: number
}

export interface ProjectDetail {
  name: string
  kind: ProjectKind
  range: DashboardRangeInfo
  /** Earliest / latest activity whatever the range (ISO); null when the project never had usage. */
  firstActivity: string | null
  lastActivity: string | null
  /** Null when the project has no usage in the range (dashes); sections are then empty. */
  headline: ProjectHeadline | null
  costSeries: { models: string[]; buckets: ProjectCostBucket[] }
  /** Cost highest first, null cost last, then name. */
  byModel: ProjectModelRow[]
  /** Cost highest first, None last. Rows add up to the headline (one task per session). */
  byTask: ProjectBreakdownRow[]
  /** A session counts in each of its values, so rows can add up to more than the headline. */
  byTaskType: ProjectBreakdownRow[]
  byTag: ProjectBreakdownRow[]
  /** Top 5 by in-range cost, null cost last. */
  topSessions: ProjectSessionRow[]
  /** Top 5 by uses, then cost, then name. */
  skills: ProjectSkillRow[]
  /** Runs highest first, then type. */
  subagents: ProjectSubagentRow[]
  /** Every session with usage in the range, newest start first. */
  sessions: ProjectSessionRow[]
}

export type ProjectDetailResult =
  | { ok: true; data: ProjectDetail }
  | { ok: false; error: 'no_consent' | 'not_found' }

// ProjectsApi.projects gains:
//   detail: (request: ProjectDetailRequest) => Promise<ProjectDetailResult>
```

`costSeries.models` is ordered by in-range priced cost, highest first (unpriced-only models last, by name), so Phase 4 colours are stable. With `headline` null, `costSeries.buckets` still lists every bucket with nulls and `models` is empty.

## 3. Repository queries and domain functions

All new SQL uses named parameters. Session id sets are passed as one JSON text parameter and expanded with `SELECT value FROM json_each(@ids)` (verified on the bundled SQLite 3.53.4), so there is no `IN (?, ?, …)` variable limit and one prepared shape per query. The repository does the `JSON.stringify`; callers pass `string[]`.

### 3.1 `src/main/store/repositories/projects.ts`

```ts
const IDS = 'SELECT value FROM json_each(@ids)'

export interface ProjectSessionKeyRow extends ProjectKeyRow { session_id: string }
/** Every stored session with its project key (same KEY and LABEL_JOIN as the list). */
export const projectSessionKeys = (db): ProjectSessionKeyRow[]
  // SELECT s.session_id, ${KEY} FROM sessions s ${LABEL_JOIN}

export interface ProjectSessionFactRow {
  session_id: string; title: string | null; started_at: string | null
  task: string | null; rating: number | null
  cost: number | null          // session_metrics.cost_micro_usd (whole session, PD12)
  api_ms: number | null        // sessions.measured_api_duration_ms
  lines_added: number | null; lines_removed: number | null
}
/** Labels and stored measures of the given sessions. */
export const projectSessionFacts = (db, ids: string[]): ProjectSessionFactRow[]
  // SELECT s.session_id, COALESCE(l.title_override, s.title) AS title, s.started_at, t.name AS task, l.rating,
  //        m.cost_micro_usd AS cost, s.measured_api_duration_ms AS api_ms,
  //        s.measured_lines_added AS lines_added, s.measured_lines_removed AS lines_removed
  // FROM sessions s LEFT JOIN session_metrics m ON … LEFT JOIN session_labels l ON … LEFT JOIN tasks t ON …
  // WHERE s.session_id IN (${IDS})

export interface ProjectRollupRow {
  session_id: string; h: string; model: string
  n: 1                          // one rollup row (for costReason's n)
  cost: number | null; unpriced: number; incomplete: number
  ti: number | null; tout: number | null; tcr: number | null; tcc: number | null
}
/** The rollup rows of the given sessions in [lo, hi] by hour_start (same bound rule as projectUsage). */
export const projectRollupRows = (db, p: { ids: string[]; lo: string; hi: string }): ProjectRollupRow[]
  // SELECT session_id, hour_start AS h, model_key AS model, cost_micro_usd AS cost, unpriced_count AS unpriced,
  //        incomplete_count AS incomplete, input_tokens AS ti, output_tokens AS tout,
  //        cache_read_tokens AS tcr, cache_creation_tokens AS tcc
  // FROM usage_rollup WHERE session_id IN (${IDS}) AND hour_start >= @lo AND hour_start <= @hi
```

Change: `projectLastActivity` (`:88`) also selects `MIN(COALESCE(s.started_at, u.hour_start)) AS first`; `ProjectLastActivityRow` gains `first: string`.

Why rows and not SQL aggregates: one query gives the headline, series, models, per-session figures and active days from the same rows, so task rows add up to the headline by construction. The rows are one per session × hour × model in the range for one project (≈ the list's `projectHours` volume). Sums use `addNullable`, which matches `SUM` (NULL only when every value is NULL).

### 3.2 `src/main/store/repositories/api-messages.ts` and `activity.ts`

- `api-messages.ts`: hoist the column list of `sessionResponses` (`:44-45`) into `const RESPONSE_COLUMNS`; add
  `responsesOfSessions(db, ids): (SessionResponseRow & { session_id: string })[]` — `SELECT session_id, ${RESPONSE_COLUMNS} FROM api_messages WHERE session_id IN (${IDS}) ORDER BY session_id, occurred_at, message_id`. (No time filter: attribution needs the whole session, §1.2.)
- `activity.ts`: hoist the `sessionToolEvents` columns (`:21-22`) into `TOOL_COLUMNS`; add
  `toolEventsOfSessions(db, ids): (ToolEventRow & { session_id })[]` and
  `subagentRunsOfSessions(db, ids): (SubagentRunRow & { session_id })[]` (`SELECT session_id, agent_id, agent_type, tool_use_id FROM subagent_runs WHERE session_id IN (${IDS})`).
- `activity.ts:116` `toolErrorCounts(db, p, sessionIds?: string[])`: when `sessionIds` is given, adds `AND session_id IN (SELECT value FROM json_each(@ids))`. The Overview call is unchanged.

`IDS` lives in one place: export `const SESSION_IDS_IN = 'SELECT value FROM json_each(@ids)'` and `idsParam(ids) = JSON.stringify(ids)` from a tiny `src/main/store/repositories/ids.ts`, imported by the three repositories.

Reused as-is: `taskTypeNamesFor`, `tagNamesFor` (`labels.ts:77,86`; IN list, called only when ids are non-empty; the 32 766-variable limit is far above one project's sessions in a range).

### 3.3 `src/analysis-engine/usage-rollup.ts`

Export `hourOf` (`:38`), unchanged.

### 3.4 `src/main/domains/projects/usage.ts` (moved helpers, no behaviour change)

From `list.ts`: `partialReason`, `costOf(t: Pick<ProjectTotals,'n'|'cost'|'unpriced'|'incomplete'>)`, `isPartial`, `changeOf`, `tokensOf`, and

```ts
export interface ProjectIndexEntry { name: string; sessions: number; nullCwd: boolean }
/** Every project name (labels incl. kept ones, folder names of unlabelled sessions), keyed by lower-case name. */
export function projectIndex(db): Map<string, ProjectIndexEntry>   // list.ts:145-158
export function kindOf(key: string, e: ProjectIndexEntry): ProjectKind // list.ts:163-168
```

Plus `emptyTotals(name)` and `addRow(t, r)` (the `start`/`add` of `usageByProject`, `:62-84`) so the detail folds its rows with the same arithmetic. `list.ts` keeps `note(t.name, …)` for current-usage names on top of `projectIndex`.

### 3.5 `src/main/domains/projects/detail.ts` (new)

```ts
export function parseProjectDetailRequest(input, opts): ProjectDetailRequest | null
  // parseInput(projectDetailRequestSchema) then parseDashboardRequest on selection
export function projectDetail(db, request, opts): ProjectDetail | null   // null = not_found
export function getProjectDetail(input, db, settings, opts = {}): ProjectDetailResult
  // granted? → parse (throw 'Invalid projects request') → projectDetail → not_found | ok
```

`projectDetail` steps:

1. `key = request.project.toLowerCase()`; `entry = projectIndex(db).get(key)`; none → `null` (PD7: rename or delete gives `not_found`). `kind = kindOf(key, entry)`.
2. `bounds = resolveBounds(...)`, `p = {lo, hi}` exactly as `listProjects` (`list.ts:113-115`); `prevP = previousPeriod(selection, bounds)`.
3. `ids` = `projectSessionKeys(db)` where `nameOf(r).toLowerCase() === key`.
4. `rows = projectRollupRows(db, {ids, ...p})`; `prevRows` likewise with `prevP` (skipped when null). `inRange` = distinct `rows.session_id`. If `inRange` is empty: `headline: null`, empty sections, buckets from `buildBuckets` with nulls, `firstActivity`/`lastActivity` from step 12.
5. **Headline** (pure helpers, exported for tests):
   - `totals = fold(rows)` with `emptyTotals`/`addRow`; `sessions` = `inRange.size`; `cost = costOf(totals)`; `change = changeOf(totals, prevTotals map | null, key)`; tokens by kind from `totals.ti/tout/tcr/tcc`, `total = tokensOf(totals)`.
   - `activeDays` = distinct `ymdKey(localYmd(Date.parse(r.h), tz))`.
   - `avgCostPerSession = cost.microUsd === null ? null : Math.round(cost.microUsd / sessions)`.
   - `rating` from facts of in-range sessions (`avg` of rated, `rated`, `of = sessions`).
   - `errorRate` from `toolErrorCounts(db, p, ids)`: `value = n > 0 ? errs / n : null`, `reason: 'no_tool_calls'` when `n === 0`.
   - `cacheHitRate(ti, tcr, tcc)`: null when any is null or the sum is 0.
   - `unitCost(facts started in range, measure)`: started in range = `started_at` non-null and `Date.parse(started_at)` in `[fromMs ?? −∞, toMs]` (All history has no lower bound). Keep sessions with `cost !== null` and measure non-null; hours measure = `api_ms`, lines measure = `lines_added + lines_removed` (both non-null). `microUsd = sum > 0 ? Math.round(costSum / (ms / 3_600_000))` resp. `Math.round(costSum / (lines / 100))`, else `null` with `reason: 'no_measure'`.
6. **costSeries**: `keys = bucketKeys(bounds, tz)`; per `(keyOf(Date.parse(h)), model)` sum priced cost (`cost !== null` only, as `costPerHour`); `models` sorted by in-range priced cost desc then name; `buckets = buildBuckets(bounds, tz).map(start → { bucketStart: iso(start), microUsd: bucket total or null, byModel })`. For All history with no rollup, `buildBuckets` returns `[]` (as Overview).
7. **byModel**: group rows by `model` → totals → `cost = costOf`, tokens, `share = cost / headline cost`, `cacheHitRate`, `microUsdPerMTokens = cost * 1e6 / tokens.total` (null when either null or 0). Sort like Overview (`dashboard.ts:135-140`).
8. **Per-session**: group rows by `session_id` → totals → `{cost: costOf, tokens: tokensOf}`; join facts (`projectSessionFacts(db, ids)`), types and tags (`taskTypeNamesFor`/`tagNamesFor` on `inRange`).
   - `sessions`: newest `startedAt` first (null last), then id.
   - `topSessions`: sort by `cost.microUsd` desc, null last, then `startedAt` desc, then id; first 5.
   - `byTask`: key = `task` (null → None). `byTaskType`/`byTag`: a session adds to each of its names; no names → None. Each row folds its sessions' totals (cost via `costOf`, tokens via `addNullable` then the any-null rule), sessions count, rating like the headline. Sort cost desc, null cost next, then name; None last. A None row appears only when at least one session has no value.
9. **Skills and subagents** (batched, PD13, plan §4):
   - `responses = responsesOfSessions(db, inRange)`, `tools = toolEventsOfSessions(db, inRange)`, `runs = subagentRunsOfSessions(db, inRange)`; `group` each by `session_id`.
   - `inHour(r) = hourOf(r.occurred_at)` in `[lo, hi]` (string compare, same as the rollup's `hour_start`).
   - Per session: `skillOf = attributeSkills(all its responses, its runs, Map(tool_use_id → message_id))`; `kept` = its in-range responses; `attributed = distinct(skillOf over all its responses)`; in-range calls = tools with `skill_name` whose `message_id` is a kept response; `matched = matchCalledSkills(calls, attributed)`. Accumulate per skill name: `uses += calls`, session set, push kept responses whose `skillOf` is that skill.
   - Rows for every name seen (called or attributed): `cost = responses.length === 0 ? {value:null,label:'estimated',reason:'no_responses'} : costFigure(responses)`. Sort `uses` desc, `cost.value` desc (null last), name; first 5.
   - Subagents: a run counts when at least one kept response has its `agent_id`; group counted runs by `agent_type` (null kept as its own row). Sort runs desc, then type (null last).
10. Session ids leave main only in `sessions` and `topSessions` (needed to open a session, PD9). Agent ids, tool ids, cwd paths, branches and notes never do.
11. `range = rangeInfo(selection, bounds, tz)`.
12. `firstActivity`/`lastActivity`: `foldByName(projectLastActivity(db), …)` for `key` (min of `first`, max of `last`).

The handler calls `getProjectDetail(input, deps.readDb, deps.settings)`; `opts` (`now`, `timeZone`) only in tests, as for the list.

## 4. IPC, preload and renderer wiring

- `src/shared/contract/projects.ts`: channel `projectsDetail: 'projects:detail'` and `ProjectsApi.projects.detail`; remove the Phase 3 half of the comment at `:5-6`. `index.ts` already spreads `projectsChannels` and re-exports types.
- `src/main/ipc/projects.ts`: `handle(IPC_CHANNELS.projectsDetail, { db: true }, (input) => getProjectDetail(input, deps.readDb, deps.settings))`.
- `src/preload/index.ts:22-24`: `detail: (request) => ipcRenderer.invoke(IPC_CHANNELS.projectsDetail, request)`.
- `src/renderer/src/lib/ipc.ts:66-69`: `detail: (request: ProjectDetailRequest): Promise<ProjectDetailResult> => window.api.projects.detail(request)`.
- `tests/frontend/helpers/test-api.ts:541`: add `detail: vi.fn().mockResolvedValue({ ok: false, error: 'not_found' })` so the `Api` stub typechecks (Phase 4 adds a factory).

## 5. Tests

Fixture for the domain test: a builder in `tests/backend/domains/projects/detail-fixture.ts` that inserts sessions (cwd, started_at, ended_at, measured ms/lines, title), labels (project, task, rating, rating_note), task types, tags, `api_messages` (model, occurred_at, four token kinds, cost status/cost, skill, agent_id), `tool_events` (skill_name, is_error, occurred_at), `subagent_runs`, then runs `recomputeUsageRollup` and `recomputeSessionMetrics` (`now` fixed) so the rollup and `session_metrics` come from the same messages. Clock `NOW = 2026-10-31T20:00Z`, zones `America/Los_Angeles` and `Asia/Kolkata` (as `list.test.ts`).

### 5.1 `tests/backend/domains/projects/detail.test.ts` (plan Phase 3 tests marked ★)

| Test | Asserts |
|---|---|
| consent first | `no_consent` for garbage input without consent; invalid input with consent throws `Invalid projects request`; empty `project` rejected. |
| ★ not_found after rename / delete | Unknown name → `not_found`. Rename label `App`→`Web`: `App` → `not_found`, `Web` → ok with the same figures. Move sessions to another project and delete the row → `not_found`. `app` finds `App` (PD7). Folder-fallback project and an unused kept project are found (unused: `kind: 'unused'`, `headline: null`, empty sections, buckets with nulls). |
| equals the list | For `today`, `7d`, `30d`, `all` and a custom span: headline `cost`, `change`, `tokens.total`, `sessions`, `activeDays`, `rating` equal the list row; `lastActivity` equals the list's. Includes a label merged with an unlabelled folder differing in case (OD5). |
| tokens by kind | input/output/cache read/cache write sums; `total` null when one kind is all-null (OD6). |
| ★ cache hit rate null when tokens null | Value = cr ÷ (in + cr + cw); null when input is null for every row; null when the sum is 0; per model the same. |
| avg cost per session | Rounded; null when cost null. |
| error rate (PD11) | Errored ÷ known-outcome calls in range; unknown-outcome calls and other projects' calls excluded; calls outside the range excluded; `no_tool_calls` when none. |
| ★ per-hour / per-100 empty when measure 0 | Only sessions **started** in range count (a session started before the range but with usage in it is left out); a session with null `api_ms` or null cost is left out; sum 0 → `microUsd: null, reason: 'no_measure'`; values: e.g. 3 000 000 µ$ over 1.5 h → 2 000 000; per 100 lines with 50+150 lines → cost ÷ 2. All history has no lower bound. |
| ★ hourly / daily / weekly buckets in local time | `today` → hour buckets from local midnight; `7d` → 7 daily buckets at LA midnights, a 23:30 PDT response lands on its local day; custom > 120 days → weekly buckets at local week starts; a DST week; Kolkata half-hour offset; bucket `byModel` values sum to `microUsd`; `models` ordered by cost. |
| ★ per-model effective $/M | `cost × 1e6 ÷ tokens`; null for an unpriced model (cost null with `unpriced` reason) and for zero tokens; `share` sums to 1 over priced models. |
| ★ task rows sum to total | `byTask` sessions, cost and tokens add up to the headline; a None row for sessions with no task; sorted cost desc, None last. |
| ★ multi-label rows can exceed | A session with two task types and two tags counts in both rows; `byTaskType`/`byTag` sums exceed the headline; None rows for sessions without any; no None row when every session has one. |
| range boundary (PD10) | A session with usage before and inside the range: its row, breakdown and top-session cost are the in-range part only. |
| ★ top 5 order | Six sessions → five, cost desc, null cost last, ties newest first. |
| ★ skills | Grouped across sessions (uses summed, sessions counted); `plugin:x` call merged into attributed `x`; a subagent response inherits the skill of an Agent call whose response is **outside** the range; a called skill with no attributed response → cost `null`, `reason: 'no_responses'`; top 5 by uses; skill cost of an in-range response only. |
| subagents | Runs per type, null type kept, a run whose responses are all outside the range not counted. |
| sessions list | Newest first, fields (title override wins, task, types, tags, rating), in-range cost and tokens. |
| ★ privacy | Seed `SECRET_` in `rating_note`, the parent segments of `cwd` (`/Users/SECRET_u/app`), `sessions.git_branch`, `tool_events.file_path_hash` and `subagent_runs.agent_id`; `JSON.stringify(result)` contains no `SECRET_`; the visible title `Visible title` does appear. |

### 5.2 Other tests

- `tests/backend/store/repositories/projects.test.ts`: `projectSessionKeys` (labelled, unlabelled with cwd, renamed); `projectSessionFacts` (title override, metrics cost, measures, task); `projectRollupRows` (ids filter, `[lo, hi]` incl. `hour_start = hi`, NULL kept); `projectLastActivity.first` (started_at, else hour).
- `tests/backend/store/repositories/activity.test.ts` (or the existing file that covers `toolErrorCounts`; create if none): `toolErrorCounts` with and without ids; `toolEventsOfSessions`, `subagentRunsOfSessions`; `responsesOfSessions` order and columns. An id list of 40 000 ids works (no variable limit).
- `tests/backend/analysis-engine/usage-rollup.test.ts`: `hourOf` export (floor, negative-safe, invalid → null).
- `tests/backend/domains/projects/list.test.ts`: unchanged and green after the helper move.
- `tests/backend/ipc/register.test.ts`: add `IPC_CHANNELS.projectsDetail` to `DB_CHANNELS` (`:48`); registration covers the new handler.
- `tests/shared/contract.test.ts:18`: channel count 48 → 49. `tests/shared/contract-schemas.test.ts`: `Api['projects']['detail']` parameter type equals `ProjectDetailRequest`; the schema needs a selection and a non-empty project and strips extra keys.
- **Perf** `tests/perf/project-detail.perf.ts` (in `vitest.perf.config.ts`'s `tests/perf/**/*.perf.ts`): one project, 2 000 sessions over 90 days, 40 responses and 15 tool calls each (80 000 responses, 30 000 calls), 3 models, skills and subagent runs; `projectDetail` for All history and 30 days. Log the times; budget 1 s for All history, 200 ms for 30 days. If over, profile first (likely the per-session attribution) before relaxing.

## 6. Docs: `docs/features/Projects_Implementation.md`

- Status: "Phase 3 (detail backend)"; the detail UI (Phase 4) and CSV (Phase 5) are not built.
- §2 Contract: add `projects:detail` (request, result, `not_found` rule: name ignoring case against labels, kept labels and folder names; consent before validation; `{ db: true }`).
- New §"Detail metrics" table: every `ProjectDetail` field with its definition (§3.5 above), including: session set = sessions with usage in the range; headline equals the list row; PD11 error rate rule (Overview parity: rejected calls with `is_error = 1` count); PD12 started-in-range and `no_measure`; cache hit rate; effective $/M; bucket sizes (PD3); breakdown arithmetic and None rows; top 5 order; skills (whole-session attribution, in-range responses and calls by the response's rollup hour, `matchCalledSkills` per session, `no_responses`); subagents (runs with an in-range response); first/last activity whatever the range.
- §5 Notes: breakdown → Sessions counts can differ for sessions crossing the range boundary (PD9, Sessions filters by start date); PD12 figures can differ from the range cost for sessions straddling the boundary (spec §7.3); privacy (fields that never leave main); perf numbers.
- §6 Source map and §7 Tests: new files and functions.

## 7. Implementation steps

Each step ends with `npm run typecheck` passing (and the named tests green).

- [x] 1. Export `hourOf` from `src/analysis-engine/usage-rollup.ts`; add its test.
- [x] 2. Add `src/main/store/repositories/ids.ts` (`SESSION_IDS_IN`, `idsParam`). Add `responsesOfSessions` (hoist `RESPONSE_COLUMNS`), `toolEventsOfSessions` (hoist `TOOL_COLUMNS`), `subagentRunsOfSessions`, optional `sessionIds` on `toolErrorCounts`; tests. Existing Sessions and dashboard tests stay green.
- [x] 3. Add `projectSessionKeys`, `projectSessionFacts`, `projectRollupRows` and `first` on `projectLastActivity` to `repositories/projects.ts`; repository tests.
- [x] 4. Move `partialReason`, `costOf`, `isPartial`, `changeOf`, `tokensOf`, the name index (`projectIndex`) and `kindOf`, plus `emptyTotals`/`addRow`, from `list.ts` into `usage.ts`; `list.ts` and `usageByProject` use them. `list.test.ts` and `dashboard.test.ts` unchanged and green.
  - Deviation: the fold helper is named `addUsage` (not `addRow`) and takes a usage row or a single rollup row; `noteProject` is exported too, because the list still adds the names of current usage to the index.
- [x] 5+6 (one step, because the registration test needs a handler for every contract channel). Contract: `projectDetailRequestSchema` and all types of §2; channel `projectsDetail`; `ProjectsApi.projects.detail`. `src/main/domains/projects/detail.ts`: `parseProjectDetailRequest`, `getProjectDetail`, and `projectDetail` with existence, bounds, ids, rows, headline only (sections empty). Wire `src/main/ipc/projects.ts`, preload, renderer `ipc.ts`, test-api stub; update `register.test.ts`, `contract.test.ts`, `contract-schemas.test.ts`. Tests: consent, validation, not_found, equals the list, tokens, cache hit, avg cost, error rate, PD12.
  - Deviation: `detail.ts` was written whole in this step (all sections); steps 7–10 add the tests for each section and are ticked when those pass.
- [x] 7. costSeries and byModel; bucket and per-model tests.
- [x] 8. Per-session rows, `sessions`, `topSessions`, `byTask`, `byTaskType`, `byTag`; breakdown, top 5, boundary and sessions-list tests.
- [x] 9. Skills and subagents (batched readers, whole-session attribution, in-range filter); skill and subagent tests.
- [x] 10. Privacy test over a fixture with `SECRET_` in every non-allowed text field.
- [x] 11. Perf case `tests/perf/project-detail.perf.ts`; run `npx vitest run -c vitest.perf.config.ts tests/perf/project-detail.perf.ts`; record the times in this plan; optimise if over budget.
  - Measured (2026-12-12, two runs): All history 259 / 256 ms, 30 days 102 / 96 ms (2 000 sessions, 80 000 responses, 30 000 calls; budgets 1 s and 200 ms). No optimisation needed.
- [x] 12. `npm run lint`, `npm run test` (backend + frontend), `graphify update .`.
- [x] 13. Update `Projects_Implementation.md` (§6 above).

## 8. Open questions (with the recommended option)

1. **Which sessions feed the sections?** Recommended: sessions with usage in the range (same set as the headline and the list's `sessions`), with in-range figures (PD10). A session started in the range with no usage in it does not appear (it has no cost to show).
2. **Which responses and calls count for skills and subagents?** Recommended: attribute over the whole session (a run's parent call may be outside the range), then keep responses whose rollup hour is in `[lo, hi]` and calls whose **response** is kept. So skill cost uses the same hour rule as the rollup, and a call with no stored time still counts.
3. **Error rate: Overview rule or Sessions rule?** Recommended: the Overview rule (`toolErrorCounts`: known outcome, `is_error = 1`, call time in range), as PD11 says, limited to the project's sessions. Rejected calls stored with `is_error = 1` count as errors there, unlike the Sessions Calls view; note it in the implementation doc.
4. **None rows when empty?** Recommended: a None row only when at least one session lacks a value (no all-zero rows).
5. **First activity.** Recommended: whatever the range, like last activity (OD3/OD4): `MIN(COALESCE(sessions.started_at, rollup hour))` over sessions with usage.
6. **Lines measure with only one of added/removed known.** Recommended: leave that session out (both must be known), so the measure is never understated.
7. **Unused project.** Recommended: `ok` with `kind: 'unused'`, `headline: null` and empty sections (the list row opens to dashes), not `not_found`.
8. **Batching.** Recommended: `json_each(@ids)` with one JSON parameter for new queries (no variable limit, one statement shape); reuse `taskTypeNamesFor`/`tagNamesFor` unchanged.
9. **Perf case.** Recommended: keep `tests/perf/project-detail.perf.ts` even if it is under budget, as a regression guard (it runs only in the perf config).
10. **Subagent rows: counts only?** Recommended: counts only, as spec §5.2.7 and the prototype. Cost per type can come later.
11. **Skills attributed but never called** (uses 0). Recommended: include them; they sort after called skills and appear only if the top 5 has room.
12. **Size of `sessions`.** Recommended: return every in-range session (a few thousand rows at most for one project); Phase 4 shows a first page with "Show all". Revisit if the perf case shows a large IPC payload cost.
13. **Series shape.** Recommended: `models: string[]` plus per-bucket `byModel` arrays aligned to it (compact, ordered, easy for a stacked chart), rather than a record per bucket.
