# Architecture & Folder Structure Review — 2026-12-10

Scope: technical architecture and folder organisation of `src/`, `tests/`, `docs/` and root tooling. Code-level bugs and style are out of scope. No project code was modified.

## Summary

The foundations are sound. There is one typed IPC contract (`src/shared/ipc-contract.ts`) used by main, preload and the renderer. The renderer reaches `window.api` only through `lib/ipc.ts`. `src/shared` has no Node or Electron imports. Heavy work runs on a worker thread that opens its own SQLite connection. Errors are logged as codes, and every IPC handler checks the sender with `assertTrusted`.

The main weakness is in the main process. It has **no data-access or service layer**. SQL is spread across about 20 modules, including the IPC layer, and domain modules depend on each other sideways. This is the root cause of most findings below. Fixing it now, while `src/main` and `src/analysis-engine` total about 9k lines, costs much less than fixing it later.

| # | Finding | Impact | Effort | Status |
|---|---------|--------|--------|--------|
| 1 | SQL spread across domains and the IPC layer; no repository layer (**done** for `src/main`, see finding) | High | M–L | Done |
| 2 | IPC handlers mix transport, validation and domain logic (**done**, see finding) | High | M | Done |
| 3 | `ipc-contract.ts` is one 1,063-line file covering every domain | High | S–M | Done |
| 4 | Sideways coupling between domains (`sessions → dashboard`, `importer → retention`) (**done**, see finding) | Medium | S | Done |
| 5 | Architectural boundaries enforced by convention only | Medium | S | Done |
| 6 | Analysis engine coupled to the SQLite connection (**done**, see finding) | Medium | M | Done |
| 7 | Composition root holds module-level mutable state (**done**, see finding) | Medium | S–M | Done |
| 8 | Hand-written input validation spread across files | Medium | M | Done |
| 9 | Renderer data access: no caching or invalidation, and the hook layer is not used everywhere | Medium | M | Optional, deferred |
| 10 | Inconsistent folder conventions in `src/main` | Low–Med | S | Done |
| 11 | Inconsistent feature layout and hidden cross-feature dependencies in the renderer (**done**, see finding) | Low–Med | S | Done |
| 12 | `tests/` does not fully mirror `src/` | Low | S | Done |
| 13 | Path aliases defined but unused (**done**, see finding) | Low | S | Done |
| 14 | Docs and context drift | Low | S | Open |
| 15 | Worker job orchestration is coupled to the worker entry | Opportunity | M | Covered by `Import_Review_2026-12-13.md` |
| 16 | Plan for more than one writer process early | Opportunity | S | Open (ADR needed) |
| 17 | Add a `data-changed` event channel from main to the renderer | Opportunity | S–M | Optional, deferred |

---

## High impact

### 1. SQL is spread across domains; there is no repository layer
**Issue.** About 20 files outside `store/` call `prepare`/`exec`/`transaction` directly:
- all of `sessions/*`
- `dashboard/dashboard.ts`, `retention/index.ts`, `transcript/locate.ts`
- `importer/import.ts`, `importer/parser/classify.ts`
- `ipc/pricing.ts` and `ipc/transcript.ts`, which are in the IPC layer itself
- all of `analysis-engine/*`

Each module takes a raw `better-sqlite3` `Database` and writes its own queries against tables that `store/schema.ts` owns.

**Why it matters.**
- Schema knowledge is copied across the codebase, so renaming a column or splitting a table means a search-and-fix across many folders.
- There is nowhere to enforce rules about the read-only versus read-write connection, transaction boundaries, or which data kinds a module may write. The `sqlite-data-layer` skill expects these rules.
- The parser (`importer/parser/classify.ts`) should only handle the file format, but it touches the DB. That weakens the "parser is the only format-aware code" boundary in `Architecture.md`.

**Recommended solution.**
- Add query modules (repositories) per table group under `store/repositories/`, for example `sessions.ts`, `api-messages.ts`, `labels.ts` and `rollups.ts` (see the target layout section). They should expose intent-named functions and receive the connection by injection.
- Domain modules call these functions instead of writing SQL.
- **Rule: all SQL lives in `store/`, including one-off queries.** Domain modules contain logic only, and `store/` contains the repositories. That gives one clear rule with no judgement calls about which queries count as "shared". The lint boundary from finding 5 can then forbid `prepare`/`exec`/`transaction` outside `store/`.
- Move existing queries over first, without changing behaviour. Start with the IPC-layer SQL (`ipc/pricing.ts`, `ipc/transcript.ts`), then `sessions/`.
- Keep the parser pure: it returns parsed records and `importer/import.ts` persists them.

**Status: done (2026-12-12); the analysis engine was finished with finding 6 (2026-12-13).** No behaviour changed. Notes:
- **Repositories.** `store/repositories/` now has `activity.ts` (tool_events, turns, compactions and subagent_runs reads), `api-messages.ts`, `import-writer.ts`, `labels.ts`, `rollups.ts` (usage_rollup: dashboard aggregates and per-session models), `session-labels.ts` (the label, tag and task-type links), `session-list.ts` (the Sessions list `WHERE`/`ORDER BY` builder), `sessions.ts` (exists, cwd, source path, detail row, expired count and ids, delete by id), `source-files.ts` and `stored-data-summary.ts`. `createImportWriter(db)` prepares the importer's 19 statements once per run, including `PRICE_INPUT_CHANGED`. `labels.ts` takes a constrained `NameTable` union and keeps the identifier maps in `store/`, so domains never pass raw table names. The sessions domain resolves project-name and date logic and passes values to `session-list.ts`.
- **Duplicates removed.** The session-existence check was in 6 places in `main` and is now one function. The subagent source-path query was in 2 places and is now in `source-files.ts`. `ipc/transcript.ts` reaches the existence check through the `sessionExists` re-export in `domains/transcript/cache.ts`; cache eviction stays in `ipc/`.
- **Transactions.** New `store/transaction.ts` has `inTransaction(db, fn)` and `transactional(db, fn)`. Domains open transactions only through these. Nested calls are savepoints, and throwing rolls back. Transaction boundaries are the same as before.
- **No SQL left in.** `ipc/pricing.ts`, `ipc/transcript.ts`, all of `domains/sessions/*`, `dashboard/dashboard.ts`, `retention/index.ts`, `transcript/locate.ts` and `importer/import.ts`.
- **Stale entries.** Three `sqlOutsideStore` entries had no SQL, only `RegExp#exec`: `dashboard/time.ts`, `importer/parser/classify.ts` and `sessions/figures.ts`. The claim above that the parser touches the DB was out of date, so no parser change was needed.
- **Engine.** `sqlOutsideStore` in `eslint.config.js` listed the 5 analysis-engine files (`price-messages`, `recompute-stale`, `reprice`, `session-metrics`, `usage-rollup`) until finding 6 moved their SQL into `store/repositories/`. The list is gone. `ipcUsesRepositories` was unchanged then (dashboard, pricing, retention); finding 2 removed it.
- **API notes.** `detail.ts#nameOptions` is now `(db, table: NameTable)`. `label-names.ts#KIND_TABLES` dropped its unused `link` field. Every other exported domain function kept its module and signature. No existing test was edited.
- **Follow-ups.** `applyRetention` deletes, then prunes labels, in separate transactions. The importer's `finish` transaction runs `readFileSync` (`readAgentMeta`) inside it. The `recomputeStale` steps commit separately. The duplicate session-exists and all-session-ids queries in the engine were removed by finding 6.
- **Tests.** 12 new: `tests/backend/store/transaction.test.ts` (4) and `tests/backend/store/repositories/{sessions (3), source-files (1), labels (2), import-writer (2)}.test.ts`.
- **Checks.** Typecheck, lint, unit (1,125 passed: the earlier 1,113 plus 12 new), perf (2) and e2e (40 passed) match the pre-change baseline. The known `Recovery.test.tsx` unhandled error is unchanged.

### 2. IPC handlers mix transport, validation and domain logic
**Issue.** The IPC layer should only receive requests: check the sender, validate the input, hand off to a domain and return the result. Today it also contains business logic and SQL.
- `ipc/index.ts` (375 lines) registers all 43 handlers in one `registerIpc` function and also holds the trust check and the dependency types. Each handler repeats the same wrapping by hand:
  ```ts
  ipcMain.handle(IPC_CHANNELS.sessionsList, (event, input: unknown) => {
    assertTrusted(event, IPC_CHANNELS.sessionsList)
    return withDb(isResetting, () => handleSessionsList(input, readDb, settings))()
  })
  ```
- Business rules and SQL live in IPC files. For example, `ipc/pricing.ts` works out which models are unpriced by querying `api_messages` directly (`detectedModels`, `hasMessages`), and `ipc/transcript.ts` queries `sessions`.
- IPC files import from each other (`ipc/dashboard.ts → ipc/pricing.ts#hasMessages`, `ipc/transcript.ts → ipc/sessions.ts#isSessionId`).
- `createPricingService` is constructed inside `ipc/index.ts` instead of in the composition root.

**Why it matters.**
- **Merge hotspot.** Every new feature edits the same 375-line `registerIpc` function.
- **Security by memory.** Each handler must remember to call `assertTrusted` and `withDb`. If one forgets, that channel accepts calls from an untrusted sender or runs during a database reset.
- **Logic can't be reused.** If the worker or another screen needs "which models are unpriced?", that logic is buried in an IPC file, so it gets copied instead of reused.
- **Harder to test.** Domain behaviour can't be tested without the IPC wrapper.

**Recommended solution.** Use a thin-adapter pattern, consistent with finding 1 (all logic in `domains/`, all SQL in `store/`):
- A shared `handle(channel, parser, fn)` helper in `ipc/index.ts` always runs `assertTrusted`, then the parser, then `withDb`, then `fn`. Handlers can't skip the security check.
  ```ts
  handle(IPC_CHANNELS.sessionsList, parseSessionListQuery, (q) => sessions.list(q))
  ```
- Each `ipc/<domain>.ts` exports `register<Domain>Handlers(handle, deps)` and contains only parse → call domain → return. `ipc/index.ts` becomes a short list of registrar calls, so a new feature means one new file plus one line.
- Move logic and SQL out of `ipc/`. For example, the unpriced-models query goes to `store/repositories/api-messages.ts`, and the rule around it goes to `domains/pricing/`. `isSessionId` moves to `domains/sessions/`, and its existence check goes to `store/repositories/sessions.ts`.
- No `ipc/* → ipc/*` imports (enforced by finding 5).
- Construct services such as `createPricingService` once in `app/index.ts` (finding 7) and pass them in.

**Status: done (2026-12-12).** No behaviour change. Notes:
- **`handle`.** `ipc/index.ts#createHandle(isResetting)` returns `handle(channel, { parse?, db, after? }, fn)`, typed as `Handle` in `ipc/guard.ts`. It runs `assertTrusted`, then `parse`, then `withDb` (only when `db: true`), then `fn`, then `after(result)` for logging (sync and async results). Registrars receive `handle` and never see `ipcMain`, so a channel cannot skip the sender check. Both `registerIpc` and `registerRecoveryIpc` build theirs from it. `db` is required, so each channel states whether it needs the reset guard. The flags match the old code exactly, including `pricing:resetModel` and `pricing:resetAll` not being guarded.
- **Registrars.** `ipc/index.ts` is now `createHandle`, `assertTrusted` and a list of calls: `registerSessionsHandlers` (sessions and label names), `registerTranscriptHandlers`, `registerPricingHandlers`, `registerRetentionHandlers` (including `data:summary`), `registerSourcesHandlers`, `registerConsentHandlers` and `registerConsentReadHandler`, `registerImportHandlers`, `registerDashboardHandlers`, `registerDiagnosticsHandlers`, `registerDatabaseHandlers`, `registerRecoveryHandlers`, `registerBootHandler`, `registerLeaveGuardHandlers`, `registerPingHandler` and `registerLogHandler`. `electron` calls (`dialog`, `shell.openPath`, `app.quit`, `app.exit`) are injected from `ipc/index.ts`, so the `electron` allowlist did not grow. The recovery boot still registers only `consent:get`, not grant, revoke or quit.
- **Logic moved to domains.** `domains/pricing/operations.ts` (`getPricing`, `setPricingRates`, `resetPricingModel`, `resetAllPricing`, `recalculatePricing`, and `detectedModels`), `domains/retention/operations.ts`, `domains/sources/operations.ts`, `domains/transcript/operations.ts`, `domains/sessions/operations.ts` and `label-operations.ts`, `domains/settings/consent.ts` (also the new home of `granted`), `domains/importer/status.ts` (`getImportStatus`), `domains/diagnostics/index.ts`, `getDashboard` in `domains/dashboard/dashboard.ts`, and `app/recovery.ts` (it needs `BootResult`, and domains may not import `app/`). `isBusy` moved to `store/errors.ts`, and the `user_version` read moved to `store/schema-version.ts`. `ping`, `log` and `database:delete` stay in `ipc/`: they only validate input and build a reply.
- **Where parsing lives.** `parse` in `handle` is used for pricing, where an invalid request has a fixed default. Other channels keep validation inside the domain function, because most check consent first (a missing consent must answer `no_consent`, not throw an invalid-input error) or return a coded result such as `invalid_days`. Parsing earlier would have changed those answers.
- **Side effects.** `clearTranscripts()` moved from `ipc/` into `revokeConsent` and `saveRetentionChange`. Retention still clears after every settled result, as before, but not when the call throws.
- **Domains and the runner.** Domains may not import `worker/`, so pricing, retention and sources declare the small runner shape they use, and `RunnerStatus` moved to `domains/importer/status.ts`. `ImportRunner` still satisfies them.
- **Lint.** `ipcUsesRepositories` and its exemption block are gone, so every `ipc/*.ts` is blocked from `store/repositories/`.
- **API notes.** The exported `handleX` functions were renamed to domain names, for example `handleRetentionSave` became `saveRetentionChange`. `createPricingService` is now built in `app/index.ts` and passed in as `pricingService`. `ipc/guard.ts` no longer holds `granted`, `isBusy` or `isSessionId`.
- **Tests.** New `tests/backend/ipc/register.test.ts` (4): every normal-boot channel is registered once, every channel (and the recovery set) refuses an untrusted sender, and only the 24 `db: true` channels reject during a reset. Handler tests moved with their logic to `tests/backend/domains/` (pricing, retention, sources, transcript, `sessions/label-operations`, `settings/consent`, and a new `diagnostics`), with assertions unchanged except imports, names and two invalid-input cases that now pass the parsed form. `tests/perf/transcript-perf.perf.ts` also imported the old handler; typecheck does not cover `tests/perf`, so the perf run caught it.
- **Checks.** Typecheck, lint, unit (1,129 passed: the earlier 1,125 plus 4 new), perf (2) and the full e2e suite (40 passed) match the baseline. The known `Recovery.test.tsx` unhandled error is unchanged.
- **Follow-ups.** `domains/settings/consent.ts` and `domains/retention/operations.ts` import `domains/transcript/cache` to drop held text, a new sideways dependency for finding 4. **Resolved by finding 4 (2026-12-13):** both now take an `onDataRemoved` callback. `granted` is still repeated at the top of about 15 domain functions; moving the consent gate into `handle` was not done, because the typed `no_consent` result has a different shape per channel (`error` or `code`).

### 3. `ipc-contract.ts` is one 1,063-line file covering every domain
**Issue.** The file holds the channel map, about 114 types, the `Api` interface and domain constants (`LABEL_LIMITS`, `LABEL_KINDS`) for every domain.

**Why it matters.**
- Every feature change touches this file, which makes it a merge hotspot.
- Domain constants and types for unrelated features end up next to each other.
- It will keep growing with every domain added.

**Recommended solution.**
- Split it into `src/shared/contract/<domain>.ts`, each exporting its channels, request and response types and a domain slice of `Api`.
- `src/shared/contract/index.ts` assembles `IPC_CHANNELS` and `Api` from the slices.
- Move domain constants into `src/shared/<domain>.ts`.
- Callers keep one import path, and the single source of truth stays.

**Status: done (2026-12-12).** Structure only; no channel, type or behaviour changed. Notes:
- **Slices.** `src/shared/contract/` has `app`, `consent`, `import`, `log`, `dashboard`, `sources`, `data` (summary and retention), `pricing`, `labels` (including bulk edit), `sessions`, `calls`, `turn-figures` and `transcript`, plus `common.ts` for `CertaintyLabel`, `NullReason` and `Figure<T>`, which several slices share. Each slice exports its own `*Channels` object and, where it has any, a `*Api` interface. `contract/index.ts` spreads the channels into `IPC_CHANNELS` and builds `Api` with `extends`. Slice dependencies form a DAG: `common` and `labels` are leaves, `calls` and `turn-figures` feed `sessions` and `transcript`.
- **Constants.** `PING_MAX_LENGTH`, `DASHBOARD_RANGES`, `SESSION_SORTS`, `SESSION_PAGE_SIZE`, `LABEL_LIMITS` and `LABEL_KINDS` moved to `src/shared/{app,dashboard,sessions,labels}.ts` and are re-exported from `contract/index.ts`.
- **Import path.** `src/shared/ipc-contract.ts` is now a one-line barrel (`export * from './contract'`), so no importer changed. A codemod to `@shared/contract` is optional and can be done gradually.
- **Count.** The file had 47 channels, not 46. A diff of the channel map before and after shows all 47 names and values unchanged.
- **Guard.** `tests/shared/contract.test.ts` checks that the channel count is 47 (a repeated key across slices would silently drop one), that names are unique, and that each is `domain:action`. It also checks that the barrel and the constants still export.
- **Checks.** Typecheck, lint, unit (1,102 passed: the earlier 1,097 plus 5 new), perf (2) and e2e (40 passed) match the pre-change baseline. The known `Recovery.test.tsx` unhandled error is unchanged.
- **Next.** Finding 8 can now put request schemas next to each slice.

---

## Medium impact

### 4. Sideways coupling between domains
**Issue.**
- `sessions/{queries,detail,labels,bulk-edit}.ts` import `projectName`, `costReason` and time helpers from `dashboard/`.
- `importer/import.ts` imports `retention` (`cutoffFor`, `deleteSessions`).
- The worker imports `sessions/labels#syncLabels`.

**Why it matters.**
- `dashboard/` is documented as read-only presentation queries, but it has become a shared utility host.
- The import pipeline depends on retention's deletion internals.
- Dependency cycles and the order of changes become hard to reason about.

**Recommended solution.**
- Move shared pure helpers (`projectName`, `costReason`, `dashboard/time.ts`) to a neutral module, for example `main/common/` or `src/shared/` if the renderer also needs them.
- Make the worker pipeline (finding 15) the place that sequences import → retention → labels, so that `importer` doesn't call `retention` itself.

**Status: done (2026-12-13).** No behaviour change. The tree had moved since the review (the `projects` domain, finding 2's operations modules), so the edges were re-traced first: besides the three listed, there were two cycles (`dashboard` ↔ `projects`, `sessions` ↔ `transcript`) and the `clearTranscripts` and `pruneUnusedLabels` edges that findings 1 and 2 left behind. Notes:
- **`main/common/`** is new and holds pure helpers (no DB, no Electron, no other main layer): `time.ts` (was `dashboard/time.ts`), `cost-reason.ts` (`costReason`, `iso`, from `dashboard/range.ts`), `project-name.ts` (was `projects/name.ts`), `retention-cutoff.ts` (`cutoffFor`, from `retention/index.ts`) and `source-roots.ts` (`inside`, `resolveRoots`, from `transcript/locate.ts`). The renderer uses none of them, so they are not in `src/shared`.
- **`domains/period/`** is new: `range.ts` (bounds, buckets, previous period; it reads the first rollup hour, so it is not pure) and `request.ts` (`parseDashboardRequest`, `DashboardOptions`), both moved out of `dashboard/`. `dashboard` and `projects` import it, which removes the cycle; `dashboard → projects/usage` stays one-way.
- **`importer ↛ retention`.** `deleteSessions` and `RetentionResult` moved to `store/repositories/session-delete.ts` (chunked deletes only). The importer keeps its inline "touched but old" delete, so counts and ordering are unchanged. This did not wait for finding 15.
- **`retention ↛ sessions`.** The four `deleteUnusedNames` calls moved to `pruneUnusedNames` in `store/repositories/labels.ts`. `sessions/labels.ts#pruneUnusedLabels` is a one-line delegate, so `bulk-edit.ts` and its tests are unchanged.
- **`settings` and `retention ↛ transcript`.** `revokeConsent` takes a required `onDataRemoved` argument, and `RetentionDeps` has a required `onDataRemoved`. The registrars (`ipc/consent.ts`, `ipc/retention.ts`) pass `clearTranscripts`, as `ipc/transcript.ts` already imports the cache for eviction. Semantics are as before: retention clears after every settled save, but not when the call throws.
- **`sessions ↛ transcript`, `sessions ↛ importer/import`.** `agentMetaPath` and `MAX_AGENT_META_BYTES` moved into `importer/parser/agent-meta.ts` (the only format-aware code), and `inside`/`resolveRoots` into `common/`. `transcript → sessions` stays one-way.
- **Kept on purpose.** `worker/import-worker.ts → retention, sessions/labels` is orchestration, not sideways coupling; finding 15 will formalise it. `settings-store → pricing` (the pricing side is type-only) and the `granted`/`SettingsStore` imports from `settings` (a leaf) remain.
- **Lint.** `sidewaysForbidden` in `eslint.config.js` lists, per domain folder, the domains it may not import (for example `sessions` cannot import `dashboard`, `projects`, `transcript` or `period`). A new zone keeps `main/common/` free of other main layers. Temporary probes of three of the rules (`common` to `store`, `importer` to `retention`, `sessions` to `dashboard`) confirmed they fire. `pricing`, `sources` and `diagnostics` have no rule yet.
- **Tests.** New `tests/backend/common/` (`time`, `cost-reason`, `project-name`, `retention-cutoff`, `source-roots`). `range.test.ts` moved to `tests/backend/domains/period/`. The `cutoffFor` test moved with its code. `consent.test.ts` and `retention/operations.test.ts` gained `onDataRemoved` assertions, including "not called when the save throws". No other assertion changed, only imports.
- **Checks.** Typecheck and lint (including prettier) are clean. Unit: 1,375 passed (the earlier 1,359 plus 16 new). Perf: 3 passed. E2E: 44 passed. The known `Recovery.test.tsx` unhandled error is unchanged.
- **Docs.** See `docs/architecture/Directory_Structure.md` (the allowed-dependency table) and the lint list in `Architecture.md`.
- **Follow-ups.** `projects/detail.ts → sessions/figures` (`costFigure`, `distinct`, `group`) is one-way and allowed, but those figure helpers could move to `common/` if `sessions` ever needs `projects`. Rules for `pricing`, `sources` and `diagnostics` can be added when they grow imports.

### 5. Boundaries are enforced by convention only
**Issue.**
- Today's clean boundaries are kept only by discipline: the renderer doesn't import main, shared has no Node imports, and only `lib/ipc.ts` touches `window.api`.
- `eslint.config.js` has no `no-restricted-imports` or boundaries rule.
- `src/shared` is compiled under both tsconfigs, so a Node import there would type-check in the node project.

**Why it matters.** These rules are among the most valuable parts of the design, and nothing stops a regression.

**Recommended solution.** Add `eslint-plugin-boundaries` or `no-restricted-imports` zones that block:
- `renderer → main | analysis-engine | electron`
- `shared → node:* | electron | better-sqlite3`
- `analysis-engine → electron | node:fs | main/*`
- `window.api` outside `lib/ipc.ts`, with `no-restricted-globals`
- `ipc/* → ipc/*`, except `index.ts`

**Status: done (2026-12-10).** Native ESLint rules, no new dependency. The rules are listed in the "Boundaries enforced by lint" section of `Architecture.md`. Notes:
- **Config.** Each zone in `eslint.config.js` lists its full set of restricted paths and patterns, because a later block replaces an earlier block's `no-restricted-imports` options.
- **Violations fixed.** `main.tsx` called `window.api` directly; it now uses `ipc.logWrite`. `ipc/dashboard.ts → ipc/pricing.ts` and `ipc/transcript.ts → ipc/sessions.ts` are gone: `isSessionId` moved to `ipc/guard.ts`, and `hasMessages` moved to `store/repositories/api-messages.ts` (it runs SQL, so it belongs in `store/`).
- **Added beyond the finding.** `electron` is restricted to the three files that need it. A SQL-outside-`store/` rule is active, with the 23 existing files listed in `sqlOutsideStore`. It matches `prepare`, `transaction`, and `exec` with a string argument only, since bare `exec` also matches `RegExp#exec`. The list should shrink as finding 1 progresses. **Update (2026-12-12):** it listed only the 5 analysis-engine files. **Update (2026-12-13):** the list is removed (finding 6), and the engine may not import `better-sqlite3` at all.
- **Window API.** `window.api` is blocked with `no-restricted-properties`, not `no-restricted-globals` (`window` itself is fine to use).
- **Not covered.** There is no rule on `src/main/**` importing `@renderer`, and `import-worker.ts` still reaches the engine by relative path (no `@engine` alias).
- **Follow-up.** The zone globs are written against today's folders. Re-point them when finding 10's `domains/` move lands. **Done (2026-12-12)** with the folder move below.

### 6. The analysis engine is coupled to the SQLite connection
**Issue.** Every analysis-engine module takes a `Database` and runs SQL itself. Its imports are clean (type-only `better-sqlite3`, no fs or Electron), but its logic and persistence are combined.

**Why it matters.**
- `Architecture.md` describes it as the "pure" calculation core.
- Today it can't be unit-tested without a DB, reused in the renderer for what-if pricing, or run over in-memory data.

**Recommended solution.**
- Split each step into two parts: (a) pure functions over plain records, for example `computeSessionMetrics(turns) → metrics`, and (b) a thin `*-job.ts` that loads data through the repositories from finding 1 and writes the results back.
- Over time, `src/analysis-engine/` should contain only (a), and the jobs should move to the worker pipeline.

**Status: done (2026-12-13).** No behaviour change: the SQL text, row order, counts and transaction boundaries are the same. Notes:
- **Engine is pure.** `src/analysis-engine/` has no `better-sqlite3` and no SQL. `session-metrics.ts` has `computeSessionMetrics({ messages, tools, turnCount })`, `usage-rollup.ts` has `computeUsageRollup(messages)` (buckets in first-seen order) and `price-messages.ts` has `priceStoredMessage(row, pricing)`. `hourOf`, `costOf`, `sumOrNull` and `sessionCostReason` stay. `recompute-stale.ts` and `reprice.ts` left the engine, since they only sequence jobs. The barrel `index.ts` re-exports the three pure modules.
- **Jobs.** New `src/main/domains/analysis/` has `price-job.ts`, `session-metrics-job.ts`, `usage-rollup-job.ts`, `recompute-stale.ts` and `reprice.ts`. Function names and signatures are unchanged (`priceSessionMessages`, `recomputeSessionMetrics`, `recomputeUsageRollup`, `recomputeStale`, `findIncompleteSessions`, `repriceAll`), so only the callers' imports changed. Each job keeps its one transaction, now through `inTransaction`. `repriceAll` keeps one `transactional` per session, and the nested jobs are savepoints as before. I chose `domains/` over `worker/` so the import pipeline (finding 15) can compose the jobs later.
- **Repositories.** `sessions.ts` gained `allSessionIds`, `existingSessionIds` and `incompleteSessionIds`. New `message-pricing.ts` (`uncostedSessionIds`, `sessionIdsWithMessages`, `clearSessionCosts`, `createMessagePricingWriter`) and `session-metrics.ts` (`createSessionMetricsWriter`, which owns the `not_computed_yet` first-insert rule). `rollups.ts` gained `createUsageRollupWriter`. Writers prepare their statements once per job call, like `createImportWriter`. Row types live in `store/`, so `store/` does not import the engine.
- **Duplicates removed.** The per-id `SELECT 1 FROM sessions` check in two jobs is now one `existingSessionIds` query (json_each) inside the job's transaction. The job filters its ids with a Set, so caller order and duplicates are kept. The all-sessions query was in 2 places and is now `allSessionIds`.
- **Lint.** `sqlOutsideStore` and its `off` block are removed, so the SQL rule covers all of `src/main` and the engine. The engine zone no longer allows type imports from `better-sqlite3`. `sidewaysForbidden` gained `analysis` (it may not import dashboard, importer, period, projects, retention, sessions, settings or transcript). Probes confirmed that a `db.prepare` in the engine and an `analysis` to `sessions` import both fail lint.
- **Callers.** `import-worker.ts` imports from `@main/domains/analysis/*`. `detail-fixture.ts`, `sessions/detail.test.ts` and `project-detail.perf.ts` changed imports only.
- **Tests.** The DB-based engine tests moved to `tests/backend/domains/analysis/` (`session-metrics-job`, `usage-rollup-job`, `recompute-stale`, `reprice`) with only their imports changed; the `hourOf` cases stayed in `tests/backend/analysis-engine/usage-rollup.test.ts`. 26 new tests: pure `compute-session-metrics` (7), `compute-usage-rollup` (6) and `price-messages` (3), and repository tests in `sessions` (4), `message-pricing` (3) and `session-metrics` (3).
- **Checks.** Typecheck and lint (including prettier) are clean. Unit: 1,412 passed (the earlier 1,386 plus 26 new). Perf: 3 passed. E2E: 44 passed. The known `Recovery.test.tsx` unhandled error is unchanged.
- **Docs.** `Architecture.md`, `Directory_Structure.md` and `Database.md` describe the pure engine and the `domains/analysis/` jobs.
- **Follow-ups.** The jobs could move into the worker pipeline with finding 15. The pure functions could now serve what-if pricing in the renderer, which was the other reason for the split.

### 7. The composition root holds module-level mutable state
**Issue.**
- `main/index.ts` (346 lines) keeps `let store`, `readStore`, `runner` and `resetting` at module scope.
- It reaches into `store/reset` and `transcript/cache` directly.
- Loggers are global singletons (`getLogger`).

**Why it matters.**
- Database reset and recovery swap connections underneath handlers that captured the old ones. The `withDb` guard exists to work around this.
- App lifecycle code can't be tested without starting Electron.

**Recommended solution.**
- Add an `AppContext`/`createApp(deps)` factory, for example in `main/app.ts`. It owns the connections, services and runner, and exposes `reset()` and `dispose()`.
- `index.ts` only wires Electron events to this object.
- Handlers fetch the current connection from the context, so they don't hold their own references.

**Status: done (2026-12-13).** No behaviour change. Notes:
- **Context.** `app/context.ts` has `createAppContext(deps)`, with no `electron` import. It owns the two connections, the import runner, the `resetting` flag and the pricing service (`createPricingService(settings)`, pure construction with no side effects). It exposes `db`, `readDb`, `runner`, `pricingService`, `isResetting()`, `reset()` (wraps `resetDatabase` with the same steps in the same order), `shutdownRunner(ms)` and `closeHandles({ ignoreErrors? })`. One `closeHandles` replaces the three hand-written copies: it closes the read connection, then the main one, clears both references and does nothing if already closed. It throws by default (the quit and reset paths) and swallows each error with `ignoreErrors` (the crash path).
- **`index.ts`.** The four module-level `let`s are now one `let ctx: AppContext | undefined` (the crash handler can fire before boot finishes). The crash, quit and reset code only call the context. `index.ts` still builds the runner dependencies and passes in `clearTranscripts`, `deleteDatabaseFiles`, the relaunch and the logger.
- **Scope decision: no getters.** Registrars still receive `Database` values at registration. The app never reopens a connection while it runs (a reset relaunches the app), and `withDb` already rejects database calls during a reset, so a captured handle is only stale while it is guarded.
- **Loggers kept.** `getLogger` stays a global singleton.
- **Tests.** `tests/backend/app/context.test.ts` adds 11 tests with fake handles and a fake runner (no Electron): the reset flag, the reset happy path and order, a sync that will not stop, a failed delete, idempotent and error-tolerant `closeHandles`, and `shutdownRunner`. No existing test was edited.
- **Checks.** Typecheck and lint (including prettier) pass. Unit: 1,386 passed (the earlier 1,375 plus 11 new), with the known `Recovery.test.tsx` unhandled error unchanged. Perf: 3 passed. E2E: 44 passed, matching the baseline.

### 8. Validation is hand-written and spread across files
**Issue.** Each handler runs its own `parseX(input: unknown)` function. The parsers live in a mix of `ipc/` and domain folders, and they are separate from the contract types they guard.

**Why it matters.**
- Types and their validation can drift apart.
- Validation can't be reused, for example in the worker or the settings file.
- The IPC trust boundary is only as strong as the weakest hand-written parser.

**Recommended solution.**
- Define request schemas next to the contract slices from finding 3, using a small schema library (zod or valibot) or a single in-house validator module.
- Infer types from the schemas.
- The shared `handle()` helper from finding 2 applies the schema automatically.

**Status: done (2026-12-12), except the `handle()` wrapper.** No validation rule changed. Notes:
- **Library and layout.** zod 4 (a runtime dependency). Request schemas are in `src/shared/contract/<domain>.schema.ts` (`app`, `calls`, `common`, `dashboard`, `data`, `labels`, `log`, `pricing`, `sessions`, `sources`, `transcript`). The contract slices re-export the request types from them with `export type`, so the sandboxed preload and the renderer never load zod. Lint enforces this, and `out/preload/index.js` requires only `electron`.
- **Where the old parsers went.** The exported `parseX` functions remain as one-line wrappers over the schemas, so every existing parser and handler test passes unchanged. Handlers use `parseInput` (null on failure) or `parseOrThrow` (a fixed message) from `src/shared/parse-input.ts`, re-exported by `ipc/guard.ts`. Each channel keeps its own failure behaviour: most throw a fixed message, and sources, retention and database return their coded results. No `invalid_input` codes were added.
- **Rules that stay out of the schemas.** Today-relative dashboard rules (a `from` in the future, clamping `to`), source path checks against the file system, the model-dependent per-field pricing errors, and the `'DELETE'` confirm check.
- **Shared helpers moved to `src/shared/`.** `normalizeName` (labels), `parseYmd` and `Ymd` (`ymd.ts`), `MAX_RETENTION_DAYS` (`data.ts`). The duplicated 4-decimal check in `pricing/service.ts` now uses `hasMaxDecimals` from `shared/pricing.ts`.
- **Types.** Inferred from the schemas for requests that have one. `LogWriteRequest` stays hand-written: the Api accepts any field value and main filters, so its input and output types differ. `tests/shared/contract-schemas.test.ts` checks that each schema agrees with its contract type and the `Api` argument type.
- **Not done.** The `handle(channel, schema, fn)` registration wrapper belongs to finding 2 (**done**: `handle` takes a `parse` function, not a schema); `parseInput` and `parseOrThrow` are its building blocks. Settings, worker-message and importer-parser validation are out of scope. The renderer has its own `normalizeName` in `components/ui/name-menu.tsx`, a candidate to share. `settings-store#validRetentionDays` has no upper bound, unlike the IPC retention check.
- **Checks.** Typecheck, lint, unit (1,113 passed: the earlier 1,102 plus 11 new, with no existing test edited), perf (2) and e2e (40 passed) match the baseline. The known `Recovery.test.tsx` unhandled error is unchanged.

### 9. Renderer data access has no caching or invalidation
**Issue.**
- Hooks use `useState`/`useEffect` with manual `refreshKey` props.
- Some components call `ipc.*` directly (`Retention.tsx`, `BulkEditDialog.tsx`), so the hook layer is not used everywhere.
- Global state is spread across three contexts.
- Routing is `useState` in `Shell.tsx`.

**Why it matters.**
- After a sync, label edit or reset, each screen refreshes on its own. Stale views and duplicate fetches get worse with every feature.
- Without URL routing there are no deep links (for example to a session), and back/forward or restoring the last view after relaunch isn't possible.

**Recommended solution.**
- Adopt TanStack Query (or a small equivalent) on top of `lib/ipc.ts`, with query keys per domain.
- Have main push a `data-changed` event (domain + ids) after imports and edits, and invalidate matching queries when it arrives.
- Route all IPC through hooks.
- Consider a hash router once session deep links are needed.

**Decision (2026-12-13): optional, deferred.** The app works correctly without this. The cost of skipping it is stale views after a sync, label edit or reset until the user refreshes or navigates, and this grows with each feature. Notes:
- **Depends on finding 17.** Invalidation needs the `data-changed` event. Without it, the cache has nothing to react to.
- **Do only if** auto-sync or live updates are planned (see `Import_Review_2026-12-13.md` findings 6 and 16), or stale views become an actual complaint.
- **Lighter option first.** Skip TanStack Query and add a small `useDataChanged(domain, refetch)` hook that replaces the `refreshKey` props. It gives most of the benefit with far less migration. Then route the direct `ipc.*` callers (`Retention.tsx`, `BulkEditDialog.tsx`) through hooks.
- **Defer.** The full TanStack Query migration and the hash router. Nothing else in the sequencing needs them.
- **Suggested order if done.** 17 plumbing, then the hook migration one domain at a time, then the direct-call cleanup.

---

## Low–medium impact (structure and consistency)

### 10. Inconsistent folder conventions in `src/main`
**Issue.**
- Some domains are folders with an `index.ts` (importer, pricing, retention, sources). Some are folders without one (sessions, transcript, dashboard). Some are single top-level files (`boot.ts`, `import-runner.ts`, `quit.ts`, `unsaved-guard.ts`, `settings/settings-store.ts`).
- The same names appear in several layers: `import.ts`, `ipc/import.ts`, `import-runner.ts`; `sessions/summary.ts` and `store/summary.ts`.
- `import-runner.ts` lives apart from `worker/`.
- Stale `.gitkeep` files remain in `src/shared`, `src/analysis-engine`, `main/importer`, `main/ipc` and `main/worker`.

**Why it matters.** Without one convention, new code has no obvious place to go, and imports reach into module internals.

**Recommended solution.**
- One folder per domain, each with an `index.ts` public API. Other modules import only that index.
- Group app lifecycle files under `main/app/` (`boot`, `quit`, `unsaved-guard`, `index`).
- Move `import-runner.ts` into `main/worker/` as `runner.ts`.
- Rename by role, for example `store/summary.ts` → `store/stored-data-summary.ts`.
- Remove the `.gitkeep` files.

**Status: done (2026-12-13).** No behaviour change. The folder move landed earlier; this closes the per-domain `index.ts` convention. Notes:
- **Pure barrels.** All 11 domains have an `index.ts` of named `export { … } from './file'` lines, curated to what code outside the domain uses. Code that lived in an index moved out first (`git mv`): `pricing/index.ts` → `bundled.ts`, `retention/index.ts` → `apply.ts`, `diagnostics/index.ts` → `info.ts`. Siblings import each other directly (`./bundled`, `./apply`, `./paths`, `./status`, `./validate`), never `./index`, which also removed the in-domain `./index` cycles. `sources/index.ts` is curated instead of `export *`.
- **Imports.** About 65 cross-boundary imports in `src/` (`app/`, `ipc/`, `worker/` and the domains) now go through `@main/domains/<domain>`; duplicate lines from one barrel were merged. `@main/domains/importer/parser` stays a documented sub-entry, since it is the only format-aware module. No runtime import cycle: the back-edges (`pricing` → `settings`, `pricing` → `importer`) are type-only.
- **Lint.** `domainInternals` (`^@main/domains/(?!importer/parser$)[\w-]+/`) is added to the generic `src/main/**` zone, the `ipc/*.ts` zone and a new block for `app/index.ts` and `ipc/index.ts`. Each domain's zone also forbids reaching into another domain's files; `diagnostics`, `pricing` and `sources` now have a zone (an empty sideways list, so only the barrel rule applies). Probes: a deep import of `settings/settings-store` in `ipc/sessions.ts`, `app/index.ts`, `domains/projects/list.ts` and `domains/pricing/service.ts` failed lint, and the `importer/parser` import in `transcript/build.ts` passed; the probes were reverted.
- **Tests.** Only `tests/backend/domains/sources/sources.test.ts` changed (its imports point at `sources/paths`, `status` and `validate`, which the curated barrel no longer re-exports). No assertion changed. Tests may keep deep-importing internals; the rule applies to `src/` only.
- **Checks.** `typecheck` and `lint` (with prettier) clean. Unit 1,412 passed, perf 3, e2e 44, all as before, and the known `Recovery.test.tsx` unhandled error is unchanged. `npm run build` succeeds, so the worker bundle still resolves.

### 11. Inconsistent feature layout in the renderer
**Issue.**
- Feature internals vary: `recovery/` has no barrel, and `sessions/detail/turns/` is three levels deep.
- `features/consent` acts as app-wide infrastructure, and seven settings screens import `useConsent` from it.
- Two features import `app/leave-guard`.
- `components/ui` contains a few domain-aware pieces (`CertaintyMark` imports contract types; `name-menu` and `TokenInput` are label-specific).
- `lib/` mixes data access (`ipc.ts`, `useLabels`, `useImportRun`) with formatting utilities.

**Why it matters.**
- Feature folders are no longer self-contained, and the "generic UI" layer starts to depend on the domain.
- Moving or deleting a feature has hidden effects elsewhere.

**Recommended solution.**
- Promote consent and the leave guard to `app/providers/`.
- Move `lib/ipc.ts` and the data hooks to `renderer/src/data/` (or `api/`).
- Move domain-aware components to `components/domain/` or into the feature that owns them.
- Document one feature template (`index.ts`, `Feature.tsx`, `use*.ts`, `components/`) and require a barrel.

**Status: done (2026-12-13).** Structure only; no behaviour change. Notes:
- **Moved (`git mv`, imports rewritten by codemod).**
  - `features/consent/ConsentProvider.tsx` and `app/leave-guard.tsx` to `app/providers/` (`ConsentProvider.tsx`, `LeaveGuard.tsx`).
  - `lib/ipc.ts`, `lib/useLabels.ts` and `lib/useImportRun.ts` to the new `data/`. `lib/` keeps `format.ts` and `dates.ts`.
  - To the new `components/domain/`: `CertaintyMark`, `Money`, `Figure`, `KpiCard`, `TokenTile` (Figure, KpiCard and TokenTile depend on CertaintyMark), `name-menu`, `TokenInput`, `Combobox`, `RatingButtons`, `lib/label-kinds.ts`, and `SourcePathField` and `sourceMessages` from `settings/sources-sync`. The last two break the consent ↔ settings loop.
  - The barrels of `features/consent` and `settings/sources-sync` no longer re-export the moved files.
- **Barrels not required (decision).** The review's "require a barrel" step is dropped to keep the `conventions.md` rule. Existing barrels stay. `conventions.md` now says barrels are optional.
- **Lint.** New renderer zones in `eslint.config.js` (each restates the full path and pattern lists):
  - `components/**` cannot import `features/`.
  - `components/ui/**` also cannot import `@shared`, `components/domain/` or `data/`.
  - `lib/**` and `data/**` cannot import `components/` or `features/`, and `lib/**` cannot import `data/`.
  - Seven temporary probe imports (one per rule) all failed lint and were removed. The `window.api` exemption now points at `data/ipc.ts`.
- **Tests.** Import paths only. Tests for the moved components moved to `tests/frontend/components/domain/` and `useImportRun.test.tsx` to `tests/frontend/data/`. No assertion changed.
- **Docs.** `Directory_Structure.md` (tree, "where does a thing go", a new "Renderer layering" section), `Architecture.md`, the frontend-design `components.md` and `conventions.md` (also dropped the nonexistent `lib/theme.ts`), and path references in the `docs/features/*_Implementation.md` files.
- **Checks.** Typecheck, lint (with prettier) and build are clean. Unit: 1,412 passed (frontend 60 files, 495 tests, as before), with the known `Recovery.test.tsx` unhandled error unchanged. E2E: 43 or 44 passed; `accessibility/keyboard.spec.ts` (and once `sessions/turn-detail.spec.ts`) fails intermittently. The same spec failed 2 of 3 runs on an untouched HEAD worktree, so it is not caused by this change.
- **Not done.** `sessions/detail/turns/` is still four levels deep, `recovery/` has no barrel and `dashboard/test-data.ts` (a fixture inside `src/`) stays. `app/ranges.test.ts` and `lib/dates.test.ts` are not matched by the frontend vitest include (`**/*.test.tsx`) and may not run. Fixing the glob would change the test count, so it is a separate follow-up.

### 12. `tests/` does not fully mirror `src/`
**Issue.** `tests/backend/app/` and `tests/backend/import-runner/` map to top-level files rather than folders. `tests/backend/integration/` and `tests/backend/shared/` have no `src` counterpart.

**Why it matters.** It's harder to find the tests for a module.

**Recommended solution.** The restructuring in finding 10 fixes most of this. Also move `tests/backend/shared` to `tests/shared/`, since shared code runs in both environments, and keep `integration/` as a documented top-level suite.

**Status: done (2026-12-13).** Structure and docs only; no assertion changed. The folder move (2026-12-12) did most of the work: `tests/backend/` mirrors `src/main`, and `tests/backend/shared` moved to `tests/shared/`. Closed out now:
- **Skipped tests.** The frontend vitest glob matched only `*.test.tsx`, so `tests/frontend/app/ranges.test.ts` and `tests/frontend/lib/dates.test.ts` never ran (the open item in finding 11). It is now `*.test.{ts,tsx}`. Both pass unchanged: frontend 62 files and 506 tests (was 60 and 495).
- **Name clash.** `tests/frontend/components/layout/Shell.test.tsx` tested `AppShell`, `PageHeader` and `Sidebar`, not `app/Shell`. It is now `layout.test.tsx`.
- **Kept on purpose.** `tests/backend/analysis-engine/` stays under `backend/` (the engine tests run in the backend project). `tests/backend/integration/` is documented as a top-level suite with no `src` counterpart.
- **Docs.** `Directory_Structure.md` and `tests/README.md`.
- **Not done.** No new tests for untested modules (most `ipc/*.ts`, `src/preload`).

### 13. Path aliases are defined but unused
**Issue.** `@shared` and `@renderer` are configured in `electron.vite.config.ts`, `tsconfig.web.json` and `vitest.config.ts`. The code uses deep relative paths instead (e.g. `../../../../shared/ipc-contract`), and `tsconfig.node.json` has no `paths` at all.

**Why it matters.** The deep relative paths break when folders move, which makes findings 3, 10 and 11 more expensive.

**Recommended solution.** Add `@shared` (and optionally `@main`) to `tsconfig.node.json`, then switch cross-layer imports to aliases with a codemod before moving any folders.

**Status: done (2026-12-10).** The finding was slightly off: the aliases were already used, but only in `tests/frontend/` (89 `@renderer` and 13 `@shared` imports). `src/` used none. What changed:
- **Aliases.** `@shared` and `@main` are now defined in every place that builds or type-checks `src/`:
  - `tsconfig.node.json` (`paths`)
  - `electron.vite.config.ts` (main build; preload and renderer already had `@shared`)
  - `vitest.config.ts` (backend project)
  - `vitest.perf.config.ts`
  - `tests/helpers/build-worker.ts`

  The last two were not in the original finding, but they bundle or run `src/` code without the electron-vite config. Without the alias they fail once `src/` uses it.
- **Imports.** A codemod rewrote 392 imports in 126 files under `src/`:
  - Every relative import of `src/shared` became `@shared/...`.
  - In the renderer, relative imports that climbed three or more levels became `@renderer/...`.
  - In `src/main` and other non-renderer code, `../` imports that cross into a different top-level `main/` folder became `@main/...`.
  - Same-folder imports (`./x`) and `../` imports within one domain folder stay relative, so they survive a domain being moved as a unit.
  - `tests/backend` is unchanged (finding 12).
- **Guard.** `eslint.config.js` now has `no-restricted-imports` rules that block relative `../shared` imports in `src/` (outside `src/shared`), and relative imports that climb three or more levels in the renderer. There is no lint rule for `@main` yet; it needs the folder layout from finding 10 to be expressible (finding 5).
- **Not aliased.** `src/main/pricing/index.ts` imports `../../../resources/pricing.json`. `resources/` is outside `src/`, so no alias covers it.
- **Checks.** Typecheck, build, unit tests (1,097 passed) and perf tests pass. The one unhandled error in `Recovery.test.tsx` and the 84 lint errors in `prototype/*.js` exist on a clean `HEAD` as well.

### 14. Docs and context drift
**Issue.**
- `.chiron-context.md` (committed) describes an older layout, such as "three DB handles" and a smaller IPC list.
- `Architecture.md` has an empty "6. Reading the dashboard" heading and a duplicated "8".
- Reviews used to live in `docs/reviews/`, which the current working tree deletes; this review is in `docs/review/`.
- Spec/Implementation pairs are incomplete: Projects has only a spec, Usage_Rollup has only an implementation, and Sessions has a Plan instead.

**Why it matters.** Agents and contributors load these files as ground truth. Stale context causes architectural decisions based on wrong assumptions.

**Recommended solution.**
- Delete `.chiron-context.md`, or regenerate it from `Architecture.md`.
- Settle on one review folder name.
- Add an "Architecture Decision Records" folder (`docs/architecture/adr/`) for decisions such as the two-connection model and the worker ownership.
- Add a docs check to the PR checklist when a module boundary changes.

---

## Opportunities (current design works)

### 15. Make the worker pipeline an explicit job graph
**Opportunity.** `worker/import-worker.ts` sequences import → reprice → recompute → retention → labels inline. Jobs are chosen with a `job: 'import' | 'reprice'` string.

**Why it matters.**
- Adding work later (backfills, new derived tables, exports) means editing the worker entry.
- The worker also imports domain modules directly.

**Recommended solution.**
- Add `worker/pipeline.ts`, with each step defined as `{ name, run(ctx), progressWeight }` and job types composed from steps.
- The worker entry only handles messages and the cancel flag.
- This also removes the `importer → retention` coupling from finding 4.

### 16. Plan for more than one writer process early
**Opportunity.** Main and the worker each hold a read-write connection, coordinated by WAL and `busy_timeout`.

**Why it matters.** As more writes are added (labels, settings, pricing edits during a sync), `SQLITE_BUSY` handling ends up spread across code paths.

**Recommended solution.**
- Write down a single-writer rule in an ADR: either all writes during a sync go through the worker, or main writes only to tables the worker never touches.
- Have the repositories from finding 1 enforce it, for example by exposing only read functions on `readDb`.

### 17. Add a `data-changed` event channel from main to the renderer
**Opportunity.** The only event pushed from main to the renderer today is `leaveGuard.onLeaveRequested`.

**Why it matters.** Import progress, sync completion and background retention already happen asynchronously, and the renderer has to poll or refresh by hand to see them.

**Recommended solution.**
- Add a typed event section to the contract (`events: { dataChanged, importProgress }`), exposed through preload as `on*` subscriptions.
- This pairs with finding 9.

**Decision (2026-12-13): optional, do only if auto-sync is planned.** The current design works, since the renderer already refreshes after the user's own actions. Notes:
- **What it is.** The main process (Node, owns the DB and worker) can't message the renderer (the React window) today, except for `leaveGuard.onLeaveRequested`. This finding adds that direction: main sends a small typed message such as `{ domain, ids }` after a sync, an edit or retention, and the preload exposes a subscribe function.
- **Why it is the cheaper half.** It is small plumbing with low risk, and it unlocks Import Review findings 6 (auto-sync refresh) and 16 (pushed progress, ending the 1 s poll in `useImportRun`). Without auto-sync, those two have little reason to exist.
- **Implementation cautions (Electron).**
  - Expose only a typed `on*` through the preload, never raw `ipcRenderer`.
  - `on*` must return an unsubscribe function, and the renderer must call it on unmount.
  - Check that the window still exists before sending (`webContents.isDestroyed()`).
  - Throttle progress events once, in main.
- **Suggested order.** Typed events in the contract, then the preload `on*`, then main sends after sync, edits and retention. Nothing needs to consume it at first.

---

## Target layout for `src/main`

This layout brings together findings 1, 2, 7, 10 and 15. The top level of `src/main` is organised by **layer**. Inside a layer, files are organised by **domain**.

```
src/main/
  app/                  composition root and lifecycle
    index.ts            wires Electron events to createApp()
    boot.ts, quit.ts, unsaved-guard.ts
  ipc/                  transport only: parse → call domain → return
    index.ts, sessions.ts, pricing.ts, ...
  domains/              business logic: no SQL, no Electron
    sessions/
    dashboard/
    pricing/
    retention/
    sources/
    settings/
    transcript/
    importer/           parser/ stays inside
  store/                data access: the only place with SQL
    connection.ts       was db.ts
    migrate.ts
    reset.ts
    schema.ts
    migrations/
    transaction.ts      inTransaction, transactional
    repositories/       one file per table group
      activity.ts
      api-messages.ts
      import-writer.ts
      labels.ts
      rollups.ts
      session-labels.ts
      session-list.ts
      sessions.ts
      source-files.ts
      stored-data-summary.ts
  worker/               worker entry, runner (was import-runner.ts), pipeline
  logging/              cross-cutting
src/analysis-engine/    stays separate; pure calculations, no database (finding 6)
src/shared/             IPC contract and pure helpers
```

**Rationale**
- The architecture is visible from `ls src/main`: app → ipc → domains → store.
- `store/` root holds database infrastructure (connection, schema, migrations, reset). `store/repositories/` holds the queries. Keep the name `store/`, since the docs and the `sqlite-data-layer` skill already use it.
- A single `domains/` parent folder makes the lint rules from finding 5 simple glob patterns:
  - `domains/**` must not import `ipc/**` or `electron`
  - only `store/**` may call `prepare`/`exec`/`transaction`
  - `ipc/**` may import `domains/**` but not `store/repositories/**`
- The current name collisions go away (`importer/import.ts`, `ipc/import.ts`, `import-runner.ts`).
- Don't nest further, for example with `services/` inside each domain. Each domain is only 1–10 files.

**Status: folder move done (2026-12-12).** Steps 1 to 3 below are complete. Step 4 is done (finding 1 for `src/main`, finding 6 for the analysis engine). Notes:
- **Moved.** `app/` (index, boot, quit, unsaved-guard), `domains/` (dashboard, importer, pricing, retention, sessions, settings, sources, transcript), `worker/runner.ts` (was `import-runner.ts`), `store/connection.ts` (was `db.ts`), `store/repositories/stored-data-summary.ts` (was `store/summary.ts`). Stale `.gitkeep` files removed. File names inside domains are unchanged and domains have no `index.ts` yet.
- **Imports.** A codemod rewrote 228 specifiers. Cross-folder imports in `src/main` use `@main/...`; the new `@engine` alias replaces the deep `../../analysis-engine/...` paths.
- **Tests.** `tests/backend/` now mirrors the layout (`domains/`, `worker/runner.test.ts`, `store/connection.test.ts`, `store/repositories/`), and `tests/backend/shared` moved to `tests/shared`.
- **Lint.** Zones re-pointed. New rules: `domains/**` cannot import `electron`, `@main/ipc`, `@main/app` or `@main/worker`; `ipc/*` cannot import `@main/store/repositories` (three files were exempt until finding 2 removed `ipcUsesRepositories`).
- **Checks.** Typecheck, build, unit tests (1,097), perf and e2e (39 passed) match the pre-move baseline. The known `Recovery.test.tsx` unhandled error, the 84 `prototype/*.js` lint errors and the `keyboard.spec.ts` e2e failure exist before the move too.
- **Docs.** See `docs/architecture/Directory_Structure.md`.

**Migration**
1. Set up path aliases first (finding 13, done), so moving folders doesn't break relative imports.
2. Move folders in a single commit with no behaviour changes, and update `tests/backend/` to mirror the new layout (finding 12).
3. Add the lint boundary rules right after the move.
4. Move SQL into `store/repositories/` gradually, domain by domain (finding 1; done for `src/main`).

---

## Suggested sequencing

1. **Guardrails first (cheap):** finding 13 (aliases), then finding 5 (lint boundaries), then removing `.gitkeep` and stale docs.
2. **Folder move:** apply the target layout for `src/main` (structure only, no behaviour change).
3. **Contract split:** finding 3, then finding 8 (schemas next to the contract slices).
4. **Main-process layering:** finding 1 (repositories), then finding 2 (thin IPC adapters), then finding 4 (decoupling), then finding 7 (AppContext).
5. **Engine and worker:** findings 6 and 15, guided by an ADR for finding 16.
6. **Renderer:** findings 17 and 9 (events plus query cache) are **optional**, needed only if auto-sync or live updates are planned (see the decisions on findings 9 and 17). If done, do 17 first, then a light version of 9. Finding 11 (folder cleanup) is independent of both.
