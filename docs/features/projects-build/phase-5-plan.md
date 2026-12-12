# Phase 5 plan: CSV export

Scope (Projects_Plan §3 Phase 5, PD14, PD15; spec §3, §8): `csv.ts`, `export.ts`, channel `projects:export` with an injected save dialog, Export buttons on the list and the detail, toasts, tests, and the CSV columns table in `Projects_Implementation.md`. No new figures, no SQL, no migration: every number comes from `listProjects` / `projectDetail`, so the CSV equals the page.

Status: **planning**. Do not implement until the orchestrator approves.

## 1. What exists (reused)

| What | Where |
|---|---|
| List figures | `listProjects(db, selection, opts)` `src/main/domains/projects/list.ts:60`; consent + parse wrapper `getProjectList` `list.ts:148`; parser `parseProjectListRequest` `list.ts:40` |
| Detail figures | `projectDetail(db, selection, project, opts)` `src/main/domains/projects/detail.ts:403` (null → `not_found`); `getProjectDetail` `detail.ts:513`; `parseProjectDetailRequest` `detail.ts:77` |
| Per-session row (title, startedAt, task, taskTypes, tags, rating, cost, tokens) | `sessionRow` `detail.ts:237`; `SessionFigures.totals` (per-session in-range totals) `detail.ts:~230`; `tokensByKind` `detail.ts:97` |
| Cost object and reasons | `costOf` `src/main/domains/projects/usage.ts:111` (`reason` = `costReason` for null, `partialReason` for partial); `costReason` `src/main/domains/dashboard/range.ts:26`; `NullReason` `src/shared/contract/common.ts:4` |
| Search rule (OD17) | `matchesProjectSearch(name, search)` `src/shared/projects.ts:5` (renderer `filterProjects` uses it) |
| Local date for the file name | `localYmd` `src/main/domains/dashboard/time.ts:43`, `ymdKey` `time.ts:74`, `defaultTimeZone` `time.ts:92` |
| Consent gate | `granted(settings)` `src/main/domains/settings/consent` (used `list.ts:154`) |
| Selection schema | `dashboardSelectionSchema` `src/shared/contract/dashboard.schema.ts:10`; `DASHBOARD_RANGES` `src/shared/dashboard.ts:1` |
| Contract | `projectsChannels` `src/shared/contract/projects.ts:6-9`; `ProjectsApi` `projects.ts:215-220`; schemas `src/shared/contract/projects.schema.ts:1-13`; spread in `src/shared/contract/index.ts:11,28` |
| IPC | `registerProjectsHandlers(handle, deps)` `src/main/ipc/projects.ts:15`; wired `src/main/ipc/index.ts:162`; `Handle` / `withDb` `src/main/ipc/guard.ts` (reset check runs once, before the handler) |
| Dialog injection precedent | `showFolderDialog` `src/main/ipc/index.ts:135-140` → `SourcesDeps.showFolderDialog` `src/main/domains/sources/operations.ts:19-20`, `browseForSource` `operations.ts:59` |
| Preload / renderer IPC | `src/preload/index.ts:22-25`; `src/renderer/src/lib/ipc.ts:68-73` |
| Toast | `Toast`, `ToastMessage`, `TOAST_MS` `src/renderer/src/components/ui/Toast.tsx:3-42` ("Errors stay inline instead"); used in `features/settings/labels/Labels.tsx:45,299` and `features/sessions/Sessions.tsx:52,94,288` |
| Page parts | `Projects.tsx:107-115` (list `PageHeader`, `{period}` as children), `Projects.tsx:159-169` (search row); `detail/ProjectDetail.tsx:86-91` (detail header), `:69` (`useProjectDetail` with `retry`) ; `Button` `components/ui/Button.tsx` (`secondary`), `Banner` |
| Prototype | `prototype/projects_page.html:304` (list Export in toolbar, right), `:408` (detail Export beside range), `:436-437` (`LIST_COLS`, `DET_COLS`) |
| Test plumbing | `tests/backend/domains/projects/detail-fixture.ts` (`session`, `response`, `call`, `run`, `derive`, `NOWISO`); privacy seeds `detail.test.ts:668-681`; `tests/backend/ipc/register.test.ts:8-26` (electron mock), `:47-67` (`DB_CHANNELS`); `tests/shared/contract-schemas.test.ts:53-68,146`; `tests/frontend/helpers/test-api.ts:742-745` (`projects` stub), `:123` (`projectSessionRow`); e2e `tests/e2e/projects/projects-detail.spec.ts:12-18` (seeding), `tests/e2e/support/app.ts` (`launchApp`), `support/env.ts` |

E2E dialog stubbing: no existing spec stubs a native dialog (Sources e2e types the path). Playwright's `ElectronApplication.evaluate` runs in main, so a spec can replace `dialog.showSaveDialog` before clicking; our wrapper reads `dialog.showSaveDialog` at call time, so the stub takes effect. No env hook or production test code is needed (Q4).

## 2. Columns

Common rules (all columns):

- **Unknown → empty cell, never 0.** A row without usage in the range has empty figures.
- **Cost** `cost_usd`: exact decimal USD from integer micro-dollars, built with integer arithmetic (`12.3456`, `0.000001`, `0`), trailing zeros trimmed, no thousands separator, no exponent, no `$`.
- **Dates**: ISO 8601 UTC with ms and `Z` (`2026-10-30T17:00:00.000Z`), normalised with `new Date(x).toISOString()`; unparseable → empty.
- **Tokens / counts**: integers (`String(Math.round(n))`).
- **`cost_status`** (always filled): `complete` · `partial_unpriced` · `partial_incomplete` (value present, `reason` set) · `unpriced` · `incomplete` · `pricing_unavailable` · `no_usage` (value empty). Derived: `cost === null` → `no_usage`; `microUsd === null` → `reason`; `reason` → `partial_${reason}`; else `complete`.
- Multi-value names (`task_types`, `tags`) joined with `"; "`, in the order the domain returns.
- No conversation text: only the session title (spec §3 allows it) and project, task, task type and tag names. Session id is an identifier.

### 2.1 List CSV (one row per project, range + search, main's order: cost highest first)

| # | Column | Source (`ProjectRow`, `ProjectListPage`) | Format | Empty when |
|---|---|---|---|---|
| 1 | `project` | `name` | text | never |
| 2 | `project_kind` | `kind` | `normal` / `unknown` / `unused` | never |
| 3 | `cost_usd` | `cost.microUsd` | USD | `cost` or `microUsd` null |
| 4 | `cost_status` | `cost` | see above | never |
| 5 | `cost_change_pct` | `change.value × 100` | number, rounded to 1 decimal (`23.4`, `-8`) | `change` or `value` null |
| 6 | `cost_change_status` | `change.reason` | `''` when shown, else `all_time` / `no_previous` / `partial`; `no_usage` when `change` null | — |
| 7 | `previous_cost_usd` | `change.previousMicroUsd` | USD | null |
| 8 | `tokens_total` | `tokens` | integer | null (OD6) |
| 9 | `sessions` | `sessions` | integer | null |
| 10 | `active_days` | `activeDays` | integer | null |
| 11 | `last_activity` | `lastActivity` | ISO | null |
| 12 | `avg_rating` | `rating.avg` | number, 2 decimals max | `rating` or `avg` null |
| 13 | `rated_sessions` | `rating.rated` | integer | `rating` null |
| 14 | `range_start` | `page.range.fromIso` | ISO | All history (null) |
| 15 | `range_end` | `page.range.toIso` | ISO | never |

### 2.2 Detail CSV (one row per session of the project with usage in the range, newest start first = `ProjectDetail.sessions`)

| # | Column | Source (`ProjectSessionRow`, `ProjectDetail`) | Format | Empty when |
|---|---|---|---|---|
| 1 | `session_id` | `sessionId` | text | never |
| 2 | `started_at` | `startedAt` | ISO | null |
| 3 | `title` | `title` | text (user title, else ai-title) | null |
| 4 | `project` | `detail.name` | text | never |
| 5 | `task` | `task` | text | null |
| 6 | `task_types` | `taskTypes` | `"; "`-joined | empty array |
| 7 | `tags` | `tags` | `"; "`-joined | empty array |
| 8 | `rating` | `rating` | integer 1–5 | null |
| 9 | `cost_usd` | `cost.microUsd` | USD | null |
| 10 | `cost_status` | `cost` | see above | never |
| 11 | `tokens_total` | `tokens` | integer | null (OD6) |
| 12 | `input_tokens` | `tokensByKind.input` (new, §3) | integer | null |
| 13 | `output_tokens` | `tokensByKind.output` | integer | null |
| 14 | `cache_read_tokens` | `tokensByKind.cacheRead` | integer | null |
| 15 | `cache_write_tokens` | `tokensByKind.cacheWrite` | integer | null |
| 16 | `range_start` | `detail.range.fromIso` | ISO | All history |
| 17 | `range_end` | `detail.range.toIso` | ISO | never |

Project-level §5.1 figures (error rate, per-hour, per-100-lines) are not per session and are not repeated on every row; the list CSV carries §4, the detail CSV the per-session figures from which cost, tokens, sessions and cache hit rate can be re-derived (Q2).

### 2.3 File format

- UTF-8 **with BOM** (`﻿`), so Excel opens non-ASCII names correctly; other tools ignore it.
- **CRLF** line endings (RFC 4180), the last record also ends with CRLF. Header row always present (a header-only file is valid).
- **Quoting** (RFC 4180): a cell is wrapped in `"` when it contains `"`, `,`, `\r`, `\n`, or leading/trailing whitespace; inner `"` doubled.
- **Injection guard** on **text cells only** (names, title, ids, joined names): a value starting with `=`, `+`, `-`, `@`, `\t` or `\r` gets a leading `'` (OWASP). Applied before quoting. Numeric cells are not guarded, so `-8` stays a number.
- **Default file name** (sanitised, `[A-Za-z0-9._-]` only, other runs → `-`, trimmed to 60 chars, fallback `project`):
  - list: `cognivo-projects-<range>-<YYYY-MM-DD>.csv`
  - detail: `cognivo-project-<name>-<range>-<YYYY-MM-DD>.csv`
  - `<range>`: `today`, `7-days`, `30-days`, `all-history`, custom `<from>-to-<to>`; date = today in `opts.timeZone`. Default folder: Downloads (`app.getPath('downloads')`).

## 3. Contract

`src/shared/contract/projects.schema.ts`:

```ts
/** projects:export. The list export applies the list's search in main (matchesProjectSearch). */
export const projectExportRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list'), selection: dashboardSelectionSchema, search: z.string().max(200) }),
  z.object({ kind: z.literal('detail'), selection: dashboardSelectionSchema, project: z.string().min(1).max(1000) })
])
export type ProjectExportRequest = z.output<typeof projectExportRequestSchema>
```

`search` max 200 matches the input's `maxLength` (`Projects.tsx:166`); extra keys stripped like the other schemas.

`src/shared/contract/projects.ts`:

```ts
projectsExport: 'projects:export'   // in projectsChannels; remove the Phase-5 comment at :5
export type ProjectExportResult =
  | { ok: true; status: 'saved'; path: string }
  | { ok: true; status: 'cancelled' }
  | { ok: false; error: 'no_consent' | 'not_found' }
// ProjectsApi.projects.export: (request: ProjectExportRequest) => Promise<ProjectExportResult>
// ProjectSessionRow gains: tokensByKind: ProjectTokens   (per-session in-range kinds; same rollup, Q2)
```

A write failure (permissions, disk full) rejects with the fixed message `Export failed` (the renderer shows an inline error); no path or OS text crosses IPC (Q5).

## 4. Backend

### 4.1 `src/main/domains/projects/csv.ts` (pure, no I/O)

- `CSV_BOM`, `CSV_EOL = '\r\n'`.
- `type Cell = { t: 'text'; v: string | null } | { t: 'num'; v: string | null }` with helpers `text(v)`, `num(v)`.
- `guardText(v: string): string` — leading `'` for `= + - @ \t \r`.
- `quoteCell(v: string): string` — RFC 4180 quoting.
- `toCsv(header: readonly string[], rows: readonly Cell[][]): string` — BOM + header + rows, CRLF; null → `''`.
- Formatters: `usd(micro: number | null)`, `isoOrEmpty(s)`, `int(n)`, `pct(fraction)`, `rating2(avg)`, `costStatus(cost: ProjectCost | null)`.
- `LIST_COLUMNS`, `DETAIL_COLUMNS` (readonly tuples; one source of truth for header order and the docs table).
- `listCsv(page: ProjectListPage, search: string): string` — `page.rows.filter(r => matchesProjectSearch(r.name, search))` → rows per §2.1.
- `detailCsv(detail: ProjectDetail): string` — `detail.sessions` → rows per §2.2.

### 4.2 `src/main/domains/projects/export.ts`

```ts
export interface ProjectExportDeps {
  /** Production wraps dialog.showSaveDialog (Downloads + CSV filter). Null when cancelled. */
  showSaveDialog: (defaultFileName: string) => Promise<string | null>
  writeFile: (path: string, data: string) => Promise<void>
}
export function parseProjectExportRequest(input, opts): ProjectExportRequest | null   // schema + parseDashboardRequest
export function exportFileName(req: ProjectExportRequest, nowMs: number, tz: string): string
export async function exportProjects(input, db, settings, deps, opts = {}): Promise<ProjectExportResult>
```

Order: consent (`no_consent`, before parsing) → parse (throw `Invalid projects request`) → **read the data synchronously first** (`listProjects` / `projectDetail`; null → `not_found` without opening the dialog) → build the CSV string → `await showSaveDialog(name)` (null → `cancelled`) → `await writeFile(path, csv)` (catch → throw `Export failed`) → `saved {path}`. Because every database read happens before the first `await`, `withDb`'s reset check covers it and no handle is used after the dialog.

`writeFile` in production is `fs.promises.writeFile(path, data, 'utf8')` (the user chose the path; the OS dialog confirms overwrite).

### 4.3 IPC

- `ProjectsIpcDeps` (`src/main/ipc/projects.ts:8`) gains `exportDeps: ProjectExportDeps`.
- `handle(IPC_CHANNELS.projectsExport, { db: true, after: logExport }, (input) => exportProjects(input, deps.readDb, deps.settings, deps.exportDeps))`. No `parse` option (consent first, as the other two). `after` logs `projects.exported` with `{ kind, status }` only (no path, no names) — if the logger is not already passed in, skip logging (Q6).
- `src/main/ipc/index.ts`: next to `showFolderDialog` add

```ts
async function showSaveDialog(defaultFileName: string): Promise<string | null> {
  const win = BrowserWindow.getFocusedWindow()
  const options = {
    defaultPath: join(app.getPath('downloads'), defaultFileName),
    filters: [{ name: 'CSV', extensions: ['csv'] }]
  }
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  return r.canceled || !r.filePath ? null : r.filePath
}
```

  and wire `registerProjectsHandlers(handle, { settings, readDb, exportDeps: { showSaveDialog, writeFile: (p, d) => writeFile(p, d, 'utf8') } })`.

### 4.4 Detail change

`sessionRow` (`detail.ts:237`) adds `tokensByKind: tokensByKind(s.totals)`. `ProjectSessionRow` gains the field (§3); `test-api.ts:123` factory gains it. Nothing in the renderer reads it.

### 4.5 Preload and renderer

- `src/preload/index.ts:22-25`: `export: (request) => ipcRenderer.invoke(IPC_CHANNELS.projectsExport, request)`.
- `src/renderer/src/lib/ipc.ts:68-73`: `export: (request: ProjectExportRequest): Promise<ProjectExportResult> => window.api.projects.export(request)`.

## 5. UI

### 5.1 Hook `src/renderer/src/features/projects/useProjectExport.ts`

`useProjectExport({ onNoConsent, onNotFound? })` → `{ exporting, toast, dismissToast, error, run(request) }`. `run` ignores a second click while `exporting`, clears `error`, awaits `ipc.projects.export`, then:

| Result | UI |
|---|---|
| `saved` | Toast title **"Exported projects"** (list) / **"Exported sessions of “alpha”"** (detail); detail **"Saved as cognivo-projects-30-days-2026-12-12.csv"** (basename via `split(/[\\/]/).pop()`) |
| `cancelled` | Toast **"Export cancelled"**, detail **"No file was saved."** (plan §3 asks for it; see Q3) |
| `no_consent` | `onNoConsent()` (existing page behaviour) |
| `not_found` | detail only: `onNotFound()` = `retry()` of `useProjectDetail`, so the page shows "This project no longer exists" |
| rejection | inline `Banner tone="error"`: **"The CSV could not be saved. Choose Export CSV to try again."** (Toast's rule: errors stay inline) |

### 5.2 Buttons

- Label **"Export CSV"** (prototype), `Button variant="secondary"`, `aria-busy` and `disabled` while exporting.
- Placement: both pages put it in the header filter row beside the period control, right-aligned (prototype `:304`, `:408`): `PageHeader` children become `<div className="flex flex-wrap items-center justify-between gap-2.5">{period}{exportButton}</div>`.
- **List** (`Projects.tsx`): shown only when `data && data.hasSessions && rows.length > 0` (OD14: no dead control). Request `{ kind: 'list', selection: range, search }`.
- **Detail** (`ProjectDetail.tsx`): shown only when `data && data.headline !== null` (not for not-found, unused, or no usage). Request `{ kind: 'detail', selection: range, project: name }`.
- Each page renders its own `<Toast>` (only one page is mounted at a time) and the error Banner at the top of its body.

## 6. Tests

| Scope item | Test |
|---|---|
| Header order, both files | `tests/backend/domains/projects/csv.test.ts`: first line after BOM equals `LIST_COLUMNS.join(',')` / `DETAIL_COLUMNS.join(',')`, asserted against literal strings (so a reorder fails) |
| Quoting | cells with `,`, `"`, `\n`, `\r\n`, leading space; round-trip through a tiny RFC 4180 parser in the test |
| Injection guard | `=SUM(A1)`, `+1`, `-cmd`, `@x`, `\tx`, `\rx` text → leading `'`; negative `cost_change_pct` unguarded |
| Empty not 0 | no-usage row: all figure cells `''`, `cost_status` `no_usage`; null tokens kind; null rating; All history `range_start` empty |
| `cost_status` values | each of the 7 values from hand-built `ProjectCost` |
| ISO dates, integer tokens, USD | `usd(1)` → `0.000001`, `usd(12_345_600)` → `12.3456`, `usd(0)` → `0`; dates end in `Z`; tokens match `/^\d+$/` |
| CSV numbers equal the page | DB-backed (detail-fixture): `listCsv(listProjects(...))` cost/tokens/sessions per row equal the `ProjectRow`s; `detailCsv` sum of `cost_usd` equals headline cost |
| No conversation text | seed `SECRET_` in prompts, responses, notes, branch, tool ids, file hashes, agent ids (as `detail.test.ts:668-681`, folder basenames clean); a session title `My title` → both CSVs contain `My title` and no `SECRET_` |
| Search respected | `listCsv(page, 'AL')` keeps only names matching `matchesProjectSearch`; `''` keeps all |
| BOM, CRLF | file starts with `﻿`, every record ends `\r\n`, no bare `\n` outside quotes |
| File name | `exportFileName` per range id, custom, sanitised name, 60-char cap, fallback |
| Export flow | `tests/backend/domains/projects/export.test.ts` with a fake dialog + temp dir: `saved` (file written, content = `listCsv`, dialog got the default name), `cancelled` (no file, no write), `not_found` (dialog never called), `no_consent` (dialog never called, garbage input not parsed), invalid input throws `Invalid projects request`, write failure → rejects `Export failed` |
| Contract | `tests/shared/contract-schemas.test.ts`: kind required, unknown kind, search > 200, empty project, bad selection, extra keys stripped; type checks `ProjectExportRequest` = `z.input`, `Api['projects']['export']` param |
| IPC registration | `tests/backend/ipc/register.test.ts`: add `projectsExport` to `DB_CHANNELS`; electron mock gains `dialog.showSaveDialog`. Channel count test covers registration. |
| Frontend | `tests/frontend/features/projects/ProjectExport.test.tsx` (`.tsx`, OI1): list button sends `{kind:'list', selection, search}`; saved toast title + file name; cancelled toast; rejection → error banner, cleared on retry; hidden with no sessions and with no search match; busy disables. Detail: sends `{kind:'detail', project}`; saved toast; `not_found` → refetch shows "This project no longer exists"; hidden when headline null. `test-api.ts` stub gains `export: vi.fn().mockResolvedValue({ ok: true, status: 'cancelled' })`. |
| e2e | `tests/e2e/projects/projects-export.spec.ts`: seed alpha (2) / beta (1) as `projects-detail.spec.ts:12-18`; grant; Projects, 30 days, search `alp`; stub `dialog.showSaveDialog` via `app.evaluate` to `env.base/list.csv`; click Export CSV; toast "Exported projects"; read file: BOM, header, exactly one data row `alpha` with sessions `2`, no `SECRET_`. Open alpha, stub to `detail.csv`, export, 2 rows. Stub `{ canceled: true }` → "Export cancelled", no file. No console errors. |

## 7. Docs

- `docs/features/Projects_Implementation.md`: §2 add `projects:export` (request, result, write failure); new **§3b CSV export** with the two column tables (§2.1, §2.2), the common rules, file format (BOM, CRLF, quoting, guard), file name, and order of operations; §6 source map (`csv.ts`, `export.ts`, `useProjectExport.ts`, `ipc/index.ts showSaveDialog`); §7 tests rows for the new files.
- `Projects_Spec.md` §8 unchanged (it points to the implementation doc).
- `docs/architecture/Architecture.md` save-dialog dependency and new channel: **defer to Phase 6** (Plan Phase 6 already lists it) — recommended.
- `.claude/skills/frontend-design/references/components.md`: no change (Toast and Button used as documented).

## 8. Steps

- [x] 1. Contract types only (no channel yet, OD9): `projectExportRequestSchema` + type, `ProjectExportResult`, `ProjectSessionRow.tokensByKind`; `sessionRow` field (`detail.ts:237`); `test-api.ts` factory field. Typecheck passes.
  - Note: `tests/backend/domains/projects/detail.test.ts` session-row `toEqual` updated with the new field.
- [x] 2. `csv.ts` (formatters, guard, quoting, `toCsv`, columns, `listCsv`, `detailCsv`) + `csv.test.ts` pure cases. Typecheck passes, test green.
- [x] 3. `export.ts` (`parseProjectExportRequest`, `exportFileName`, `exportProjects`) + `export.test.ts`. Then, in one change: `projectsExport` channel + `ProjectsApi.projects.export`, `ProjectsIpcDeps.exportDeps`, handler in `ipc/projects.ts`, `showSaveDialog` + wiring in `ipc/index.ts`, preload, `lib/ipc.ts`, `test-api.ts` `export` stub, register test (`DB_CHANNELS`, electron mock). Typecheck passes, backend IPC tests green.
  - Note: file-name date uses `formatYmd` (zero-padded), not `ymdKey`. `tests/shared/contract.test.ts` channel count 49 → 50. Invalid-input and parse cases live in `export.test.ts`.
- [x] 4. DB-backed `csv.test.ts` cases (equal to page, `SECRET_` privacy, search) and contract-schema cases. Typecheck passes, tests green.
- [x] 5. `useProjectExport.ts`; list Export button, Toast, error banner in `Projects.tsx`. Typecheck passes.
  - Note: the Phase 2 assertion "no Export button" in `Projects.test.tsx` now expects the button.
- [x] 6. Detail Export button, Toast, banner, `not_found` → `retry` in `ProjectDetail.tsx`. Typecheck passes.
- [x] 7. `ProjectExport.test.tsx` (list + detail). Typecheck, lint, frontend tests green.
- [x] 8. e2e `projects-export.spec.ts` (`npm run build` first). Typecheck passes, spec green.
- [x] 9. `Projects_Implementation.md` (§2, §3b, §6, §7). `npm run typecheck`, `npm run lint`, `npm run test`, `graphify update .`.

## 9. Open questions (with recommendation)

1. **BOM and line ending.** Recommend UTF-8 BOM + CRLF (Excel-safe, RFC 4180). Alternative: no BOM + LF (cleaner for scripts; Excel garbles non-ASCII).
2. **Per-kind tokens in the detail CSV.** Recommend adding `ProjectSessionRow.tokensByKind` (same rollup, no new figure) so the detail CSV has the prototype's four token columns and cache hit rate can be re-derived. Alternative: `tokens_total` only, no contract change.
3. **Cancelled toast.** Recommend following the plan ("Export cancelled · No file was saved."). Alternative: silent, as most desktop apps do; the user just pressed Cancel.
4. **E2E dialog stub.** Recommend `app.evaluate(({ dialog }, p) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: p }) }, path)` — no production test hook. Fallback if the bundle captures the function: an env var `COGNIVO_E2E_SAVE_PATH` honoured only when `!app.isPackaged`.
5. **Write failure.** Recommend a thrown fixed `Export failed` (result set stays `saved | cancelled | no_consent | not_found`, as asked). Alternative: typed `{ ok:false, error:'write_failed' }` — slightly nicer copy, one more contract value.
6. **Logging.** Recommend an `after` log `projects.exported {kind, status}` only if `ProjectsIpcDeps` gets the `ipc` logger cheaply; otherwise none in v1.
7. **List row order.** Recommend main's default (cost highest first), not the user's on-screen sort (spec §8 names range and search only; keeps the request small). Alternative: send `sort` too.
8. **Range columns.** Recommend `range_start` / `range_end` on every row so combined files stay self-describing. Alternative: range only in the file name.
9. **Detail export cost.** `projectDetail` also computes skills (≈258 ms worst case, Phase 3 perf). Recommend reusing it as is. Alternative: an option that skips skills and subagents for export.
10. **Multi-value separator.** Recommend `"; "` (readable; names containing `;` are ambiguous but rare). Alternative: JSON array text.
