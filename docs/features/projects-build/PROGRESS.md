# Projects build: progress ledger

Working ledger for building [Projects_Spec.md](../Projects_Spec.md) by [Projects_Plan.md](../Projects_Plan.md). Delete this folder in Phase 6 once `Projects_Implementation.md` covers everything.

Branch: `feat/projects-page`. Started 2026-12-12.

## How to resume (read this first)

If you are a new agent picking this up (for example after a usage limit or network failure), the user may simply say: *"Read `docs/features/projects-build/PROGRESS.md` and continue orchestrating the Projects build."* Then:

1. Read this file, then `../Projects_Plan.md`, `../Projects_Spec.md`, and the plan file of the first phase that is not `done`.
2. Run `git log --oneline -15`, `git status` and `git diff --stat`. Uncommitted changes are work from a step that may have been cut off.
3. Run `npm run typecheck` and the tests the plan names for that phase. Do not trust checkboxes alone: a ticked step whose tests fail is not done.
4. Continue from the first unchecked step (or redo a half-done one). Keep ticking steps in the phase plan as you finish them and update the table below.
5. Role: you are the **orchestrator**. For each phase, launch one subagent that (a) writes `phase-N-plan.md` without changing code, then (b) after your review, implements it. You verify (typecheck, lint, tests, `graphify update .`), update docs, commit, and move on. Phases run **sequentially**. e2e tests run in the phase that adds them.
6. The user does not approve plans. Record every decision made on their behalf in the **Decisions log** below; it is reported to them at the end.

Rules for every subagent prompt: run `graphify query "<question>"` before grepping or reading source (see `CLAUDE.md`); all SQL lives in `src/main/store/` repositories, domains are logic only; follow the `frontend-design`, `testing` and `sqlite-data-layer` skills; never modify `../References`; do not commit (the orchestrator commits).

## Phase status

| Phase | Status | Plan | Commit | Notes |
|---|---|---|---|---|
| 1. List backend + Overview on labels | done | [phase-1-plan.md](phase-1-plan.md) | (see git log: "feat: Projects list backend") | typecheck, lint, 1183 tests green. Deviations noted in plan. |
| 2. List UI | done | [phase-2-plan.md](phase-2-plan.md) | (git log: "feat: Projects list UI") | typecheck, lint, 1230 unit tests, projects + keyboard e2e green. |
| 3. Detail backend | done | [phase-3-plan.md](phase-3-plan.md) | (git log: "feat: Projects detail backend") | typecheck, lint, 1277 tests green; perf All history ~258 ms (budget 1 s), 30 d ~100 ms (budget 200 ms). |
| 4. Detail UI | done | [phase-4-plan.md](phase-4-plan.md) | (git log: "feat: Projects detail UI") | typecheck, lint, 1323 unit tests, 18 e2e (projects, accessibility, sessions, dashboard) green. |
| 5. CSV export | done | [phase-5-plan.md](phase-5-plan.md) | (git log: "feat: Projects CSV export") | typecheck, lint, 1359 unit tests (exit 1 only from OI3), 3 projects e2e green. |
| 6. Docs close-out | done | [phase-6-plan.md](phase-6-plan.md) | | |
| Final review | not started | | | |

Statuses: `not started` → `planning` → `plan approved` → `implementing` → `verifying` → `done`.

## Decisions log (made by the orchestrator on the user's behalf)

| # | Phase | Decision | Why |
|---|---|---|---|
| OD1 | setup | Branch `feat/projects-page` created from `chore/code-clean-up` (HEAD `502b852`), carrying the untracked plan and `Skills_Restructure_Spec.md`. | User chose a new branch from the current one. |
| OD2 | 1 | Previous period length is `hi − lo + 1` ms (hi inclusive), so a custom range's previous period keeps its first hour. | PD4's `hi − lo` drops one hour. |
| OD3 | 1 | Last activity is shown even when the project has no usage in the range (other fields are dashes). | Spec §4: "whatever the range". |
| OD4 | 1 | Last activity = `MAX(COALESCE(sessions.ended_at, hour_start))` over sessions with usage. | Exact time, matches Sessions. |
| OD5 | 1 | Sessions with no labels row group under their folder name, merged with labels ignoring case (label spelling wins), as Sessions does. | PD1 is silent; keeps Overview stable. |
| OD6 | 1 | Tokens are null (dash) when any of the four token kinds is unknown for the project. | Same rule as Sessions; avoids understated totals. |
| OD7 | 1 | A null current cost hides the change with reason `partial`. Reason order: `all_time` → `partial` → `no_previous`. Change is a fraction (0.23 = +23%). | Spec §7.2 doesn't cover a null current cost. |
| OD8 | 1 | Overview headline "Projects" now counts Unknown and unpriced-only projects. | Equals the list's rows with usage. Mention in PR. |
| OD9 | 1 | Channels are added per phase (`projects:detail` in 3, `projects:export` in 5). | Registration test requires a handler for every contract channel. |
| OD10 | 1 | Rating "n of m": m = sessions with usage in the range. | Matches the Sessions column. |
| OD11 | 1 | A custom range's previous period across a DST change is equal length in ms, not whole local days. | Spec §2 defines it by length. |
| OD12 | 1 | `projectHours` (one row per project × hour) accepted without a perf case for now. | Revisit if the list exceeds ~200 ms. |
| OD13 | 1 | Helpers move to `dashboard/range.ts`; `projectName` moves to `domains/projects/name.ts`. | Avoids projects ↔ dashboard import cycle. |
| OD14 | 2 | No Export button until Phase 5 (rather than a disabled one). | Avoid a dead control. |
| OD15 | 2 | New shared focusable `Tooltip` (extracted from `CertaintyMark`) for change reason, rating "n of m" and partial reason; badges use native `title`. | Keyboard-accessible tooltips; one look. |
| OD16 | 2 | ▲/▼ change arrows in ink colour, not red/green; `conventions.md` §9 gets an exception for these arrows. | Green/amber/red are reserved for health/status; arrow + text means colour isn't the only signal. |
| OD17 | 2 | `Money` moves to `components/ui`; `selectionKey` to `app/ranges.ts`; search rule `matchesProjectSearch` in `src/shared/projects.ts` (reused by CSV export in main). | Features must not import each other's internals; one search rule for UI and export. |
| OD18 | 2 | DataTable: a column's first click sorts ascending (existing rule); missing values sort last in both directions. | Consistent with other tables; dashes never float to top. |
| OD19 | 2 | DataTable rows open on click (not from nested controls or text selection); Enter opens only when the row itself has focus. | Behaviour change from "Enter anywhere in row"; no caller relied on it. |
| OD20 | 2 | Sidebar "Projects" closes an open project; both Overview and Projects report their loaded range to Shell for the shared PeriodControl. | Same as Sessions; PD2. |
| OD21 | 2 | The Unknown badge reads "Unknown folder". | The row name is already "Unknown". |
| OD22 | 3 | Detail sections cover sessions with usage in the range, using their in-range figures; the sessions list returns every such session. | Same set as the list row and headline (PD10). |
| OD23 | 3 | Skills: attribute over the whole session, then count responses whose rollup hour is in range, and calls whose response is kept. Attributed-but-never-called skills are included, sorting after called ones. | A subagent's parent call may fall outside the range; skill cost matches the rollup's hour rule. |
| OD24 | 3 | Error rate uses the Overview rule (`toolErrorCounts`), so rejected calls stored with `is_error = 1` count as errors (unlike the Sessions Calls view). Documented. | PD11. |
| OD25 | 3 | None rows only appear when at least one session lacks that value. | No all-zero rows. |
| OD26 | 3 | First activity ignores the range, like last activity: `MIN(COALESCE(started_at, rollup hour))`. | Consistent with OD3/OD4. |
| OD27 | 3 | Cost per 100 lines only counts sessions where both lines added and removed are known. | Never understates the measure. |
| OD28 | 3 | Opening an Unused project returns `ok` with `headline: null` and empty sections, not `not_found`. | It exists in Labels. |
| OD29 | 3 | Batched reads pass session ids as one JSON parameter via `json_each`; a perf case (80k responses) is kept as a regression guard. | No SQL variable limit; plan §4 risk. |
| OD30 | 3 | Subagents show counts only; cost series shape is `models[]` + per-bucket arrays aligned to it. | Spec §5.2.7; compact for a stacked chart. |
| OD31 | 4 | Clicking a breakdown row resets all Sessions filters and search (keeps sort), then applies project + value + range days. | `update` merges; stale filters would narrow the list unexpectedly. |
| OD32 | 4 | The detail tab is kept when opening another project (as Sessions does). | Consistency. |
| OD33 | 4 | Breakdown rows whose project name exceeds 200 characters (Sessions' filter limit) are not clickable, with a note. | Sessions would reject the filter. |
| OD34 | 4 | Detail sessions table shows 10 rows with "Show all n", no paging. | Prototype. |
| OD35 | 4 | `StackedBarChart` is a new component (BarChart look, LineChart keyboard + table toggle); `modelSeries` moves to `components/charts/`. | Keeps BarChart simple; features can't import each other. |
| OD36 | 4 | KPI strip has **5** cards: Cost, Tokens, Sessions, Avg rating, Cache hit rate (orchestrator override of the subagent's 4). Other headline figures go in an Efficiency panel on the Overview tab; first/last activity in the header line. | Matches prototype; cache hit is the key cost-explaining metric (spec §7.1). |
| OD37 | 4 | No usage in the range: banner with "Widen to All history", no KPI strip or tabs. | Nothing to show but dashes. |
| OD38 | 4 | Opening a session from the detail closes the project, so the session's Back returns to the Sessions list, not the project. Accepted for v1. | Sessions owns its Back; a return-to-project would need new navigation state. |
| OD39 | 4 | The chart's "Other models" series is summed in the renderer, as Overview's Spend by model already does. | Existing precedent; presentation-only grouping. |
| OD40 | 5 | CSV files are UTF-8 with BOM and CRLF line endings; multi-value cells (task types, tags) are joined with `"; "`. | Excel opens them correctly. |
| OD41 | 5 | List CSV: 15 columns; detail CSV: 17 columns (one row per session, incl. the four token kinds via new `tokensByKind` on `ProjectSessionRow`). `range_start`/`range_end` on every row. `cost_status` always set (complete, partial_unpriced, partial_incomplete, unpriced, incomplete, pricing_unavailable, no_usage). Dates ISO in UTC. Columns fixed in `Projects_Implementation.md` §3b. | Spec §8; maps cleanly into other tools. |
| OD42 | 5 | Injection guard on text cells only (`= + - @`, tab, CR), so negative numbers stay numbers. | Spec §8 + CSV injection risk. |
| OD43 | 5 | The list export uses main's default sort (cost desc), not the on-screen sort; it does respect range and search. | Spec §8 requires range and search only. |
| OD44 | 5 | Toasts for "Exported" and "Export cancelled"; errors show as an inline Banner (Toast convention). A write failure throws a fixed "Export failed" rather than a typed result. `not_found` on detail re-fetches to show the not-found state. | Toast component rules; keep the contract small. |
| OD45 | 5 | Save dialog defaults to Downloads; injected like `showFolderDialog`; e2e stubs it via `app.evaluate` (no production test hook). The export writes no log (the optional `{kind, status}` log was skipped: no logger is injected in this path). | No test-only code paths in production; no user data in logs. |
| OD46 | 5 | The detail export reuses `projectDetail` as is (incl. skills, ≤ ~258 ms worst case). | No duplicate logic; cost acceptable. |
| OD47 | 6 | Acceptance criterion 2 is met by cost per project and sessions/tokens summing to the Overview totals (Overview has no per-project tokens or sessions); a token-sum assertion is added to `list.test.ts` and the criterion reworded. | Overview cannot show per-project tokens to compare. |
| OD48 | 6 | The detail CSV stays one row per session; project-level rates (error rate, cache hit rate, cost per active hour, per 100 lines) are not in it. Spec §8 is reworded to say so. | Per-session rows can't carry project-level rates without repeating them. **Flag to user.** |
| OD49 | 6 | PD/OD ids cited in code comments and test names are kept; `Projects_Implementation.md` gets a Decision index defining every PD and OD id, since the plan and ledger are deleted after the final review. Spec drops the ids. README links spec + implementation only. | Comments stay traceable after the plan is deleted. |

## Open issues

- **OI1 (pre-existing, not fixed):** the frontend vitest project only matches `tests/frontend/**/*.test.tsx`, so `tests/frontend/lib/dates.test.ts` and `tests/frontend/app/ranges.test.ts` never run. Projects tests use `.test.tsx` to avoid this. Raise with the user; fix outside this feature.
- **OI2:** `tests/e2e/accessibility/keyboard.spec.ts` flaked during Phase 2 (consent-modal focus, Custom… focus); passed 2/2 when re-run by the orchestrator. Watch in later phases.
- **OI3 (pre-existing, not fixed):** `npm run test` exits 1 because of one unhandled error in `tests/frontend/features/recovery/Recovery.test.tsx` ("renders the normal app when ok": `window.api.leaveGuard` is undefined in its stub, `lib/ipc.ts:144`). Reproduced at the branch base `502b852`; all tests pass. Fix outside this feature (add `leaveGuard` to that test's API stub).
- **OI4:** the Phase 4 subagent saw one non-repeating failure in `tests/frontend/features/projects`; the orchestrator ran it 4 more times, all green. Watch.
