# Directory structure

Where every folder is, what it is for, and where a new file goes. For how the parts work together, read [Architecture.md](Architecture.md). For the database, read [Database.md](Database.md).

Last updated after the `src/main` layout move (finding 10 of `docs/review/Architecture_Review_2026-12-10.md`), the Projects feature (2026-12-12) and the removal of sideways coupling between domains (finding 4, 2026-12-13).

## The repository at a glance

```
Cognivo/
  src/                 All application code
    main/              Electron main process (backend)
    preload/           The window.api bridge
    renderer/          The React UI
    shared/            Contract and pure helpers used by every side
    analysis-engine/   Pure calculations over plain records (no database)
  tests/               Every automated test
  docs/                Product, architecture, features, reviews
  resources/           Files bundled with the app (pricing.json)
  scripts/             Node scripts for the database, test runner and history survey
  prototype/           Static HTML design prototype (reference only, not shipped)
  .claude/             Project skills and settings for Claude Code
  <config files>       package.json, tsconfig*.json, eslint, vitest, electron-vite, playwright, electron-builder
```

## `src/main`: four layers

The top level of `src/main` is organised by **layer**. Inside a layer, files are organised by **domain**. Dependencies point one way:

```
app  ->  ipc  ->  domains  ->  store
          \           |           ^
           \          v           |
            \-> worker --> common (pure helpers, imported by any layer)
```

```
src/main/
  app/                 Composition root and lifecycle
    index.ts           App start: single-instance lock, security rules, window, shutdown. Wires everything.
    boot.ts            Opens the database or reports a recovery code
    context.ts         App context: owns the database connections, runner and reset flag (no electron)
    quit.ts            Quit handling
    unsaved-guard.ts   Leave-guard for unsaved edits
  ipc/                 Transport only: check the sender, validate input, call a domain, return the result
    index.ts           `createHandle` (sender check, parse, reset guard) and `registerIpc`: a list of registrar calls (the only file that may import electron here)
    guard.ts           The `Handle` type, `withDb`, `parseInput` / `parseOrThrow`
    <group>.ts         One registrar per channel group (`registerSessionsHandlers`, `registerPricingHandlers`, ...): parse, call a domain, return
  common/              Pure helpers shared by several domains (no DB, no electron, no other main layer): time.ts (time zones, calendar days), cost-reason.ts (`costReason`, `iso`), project-name.ts, retention-cutoff.ts (`cutoffFor`), source-roots.ts (`inside`, `resolveRoots`)
  domains/             Business logic. No electron, no ipc/app/worker imports. Each domain has a pure-barrel `index.ts` (its public API); outside callers import only it, except `importer/parser`. Tests may deep-import.
    dashboard/         Read-only queries behind the Overview
    diagnostics/       Log folder and app version for the Diagnostics screen (`info.ts`)
    importer/          Finds history files and imports them in batches
      parser/          The only code that knows the Claude Code file format
    period/            Range bounds, buckets, previous period and `parseDashboardRequest`: shared by dashboard and projects
    pricing/           Bundled price list (`bundled.ts`) plus custom prices from settings
    projects/          Projects list, detail and CSV export (read-only figures)
    retention/         Session-level retention: cutoff, preview, delete pass (`apply.ts`)
    sessions/          List, detail, calls, turn figures, labels, bulk edit
    settings/          settings.json: consent, sources, retention, custom prices, last sync time
    sources/           Path rules, validation and status of each source
    transcript/        Builds a readable transcript from Claude's file (memory only, cached)
  store/               Data access: database infrastructure, and the only place with SQL in `main/`
    connection.ts      Opening connections (openStore, openReadOnly, openDrizzle)
    schema.ts          Drizzle schema, the single source of truth for tables
    migrate.ts         Versioned migrations and the newer-schema check
    reset.ts           Delete and recreate the database
    migrations/        Generated SQL (do not edit by hand; run npm run db:generate)
    transaction.ts     inTransaction and transactional: the only way domains open transactions
    repositories/      Query modules, one file per table group (sessions, session-list, labels, rollups, projects, activity, ids, import-writer, ...)
  worker/              The import worker thread
    import-worker.ts   Worker entry: sequences import, reprice, recompute, retention, labels
    runner.ts          Main-side owner of the worker: start gating, status, cancel, shutdown
    messages.ts        Message types between runner and worker
  logging/             Logger that never records private content (cross-cutting)
  env.d.ts             electron-vite type reference
```

### Rules per layer (enforced by `eslint.config.js`)

| Layer | May import | Must not |
| --- | --- | --- |
| `app/` | everything in `main/`, `electron` | - |
| `ipc/` | `domains/`, `worker/` types, `app/` types, `ipc/guard` | `electron` (except `ipc/index.ts`), other `ipc/*` files, `store/repositories/` |
| `domains/` | `store/`, `common/`, `@engine`, `@shared`, and the few domains each folder is listed to use (see below) | `electron`, `ipc/`, `app/`, `worker/`, and the sideways edges below |
| `common/` | `@shared`, Node built-ins | `electron`, `store/`, `domains/`, `ipc/`, `app/`, `worker/` |
| `store/` | `logging/`, `@shared`, `better-sqlite3`, `drizzle-orm` | domains, ipc |
| `worker/` | `domains/`, `store/`, `@engine` | `electron` |
| SQL calls (`prepare`, `transaction`, `exec`) | allowed in `store/` | elsewhere in `main/` and `analysis-engine/` |

### Dependencies between domains (finding 4)

A domain may import only the domains below it in this table, plus `store/` and `common/`. `settings` and `pricing` are leaves that any domain may use for `SettingsStore`, `granted` and the price list. `eslint.config.js` (`sidewaysForbidden`) fails on any other edge, so a new shared helper goes in `common/` (pure) or `period/` (reads the database), not into a neighbour's folder.

| Domain | Imports from |
| --- | --- |
| `dashboard` | `period`, `projects/usage`, `pricing`, `settings` |
| `projects` | `period`, `sessions/figures`, `settings` |
| `period` | nothing (`common`, `store` only) |
| `sessions` | `importer/parser`, `settings` |
| `transcript` | `sessions`, `importer/parser`, `settings` |
| `importer` | `parser` (its own), `store` only |
| `retention`, `sources`, `pricing`, `diagnostics` | `settings`; `pricing` also reads the `RunnerStatus` type from `importer` |

Two things the domains no longer do: `importer` does not call `retention` (the inline delete uses `store/repositories/session-delete.ts`), and `settings` and `retention` do not import the transcript cache (the IPC registrar passes `clearTranscripts` in as `onDataRemoved`). The worker still sequences import, retention and labels; that is its job (finding 15 will make it a pipeline).

## Other `src` folders

```
src/preload/index.ts   Exposes the fixed window.api list; nothing else
src/shared/            contract/ (channels and types, one file per domain, plus <domain>.schema.ts zod
                       request schemas for main; ipc-contract.ts re-exports it), app, data, dashboard,
                       labels, projects (search rule), sessions (domain constants), parse-input, ymd, log-types, model-id,
                       pricing, turn-filter. No Node, Electron or DOM imports; runs in main and renderer.
src/analysis-engine/   price-messages (priceStoredMessage), session-metrics (computeSessionMetrics), usage-rollup
                       (computeUsageRollup, hourOf), turn-assignment, skill-attribution. Pure functions over plain
                       records: no database, no Electron, no fs, no clock. The jobs that load and store them live
                       in src/main/domains/analysis/.
src/renderer/
  index.html           Page shell with the CSP meta tag
  src/
    main.tsx, App.tsx  Start the UI; App asks main for the boot state first
    app/               Shell (renders the current page), nav, period control; providers/ (ConsentProvider, LeaveGuard)
    features/          One folder per screen: dashboard/, projects/ (detail/), sessions/ (detail/, bulk/), consent/, recovery/,
                       settings/ (labels, data-privacy, sources-sync, pricing, diagnostics)
    components/        Reusable pieces: ui/ (generic: DataTable, Tooltip; no @shared, data/ or feature imports),
                       domain/ (know the contract: Money, Figure, CertaintyMark, label pickers), charts/, layout/
    data/              ipc.ts (the only file that calls window.api) and the hooks shared by several screens
                       (useImportRun, useLabels)
    lib/               Pure helpers: formatting (format.ts) and dates (dates.ts)
    styles/            tokens.css, themes/ (light and dark)
```

### Renderer layering

Dependencies point down only: `features/` and `app/` may use `components/` and `data/`; `components/domain/` may use `components/ui/`, `data/` and `lib/`; `components/ui/` and `lib/` use neither features nor each other's upper layers. Lint enforces it (`eslint.config.js`, renderer zones). Barrels (`index.ts`) are optional in the renderer, so deep imports within a feature are fine; across features, import the file or the barrel if one exists.

A feature folder usually holds the page component, its `use*.ts` hooks, and a `components/` or `<part>/` folder for pieces only that feature uses.

## Path aliases

| Alias | Points to | Used in |
| --- | --- | --- |
| `@shared/*` | `src/shared/*` | main, preload, renderer, analysis-engine, tests |
| `@main/*` | `src/main/*` | `src/main` for imports that cross a folder |
| `@engine/*` | `src/analysis-engine/*` | `src/main` |
| `@renderer/*` | `src/renderer/src/*` | renderer and frontend tests |

Imports inside one folder (`./x`) or one domain (`../x`) stay relative so a domain can move as a unit. Backend tests import `src/` by relative path.

An alias is defined in `tsconfig.node.json` or `tsconfig.web.json`, `electron.vite.config.ts`, `vitest.config.ts`, `vitest.perf.config.ts` and `tests/helpers/build-worker.ts`. Add a new alias to all of them.

## `tests/`

Tests mirror `src/`. Find a module's tests by following the same path.

```
tests/
  backend/             Vitest (node). Mirrors src/main and src/analysis-engine.
    app/               src/main/app
    common/            src/main/common
    domains/<domain>/  src/main/domains/<domain>   (fixture.ts helpers sit beside the tests)
    ipc/               src/main/ipc (register.test.ts: every channel is trusted and guarded)
    store/             src/main/store (repositories/ for store/repositories)
    worker/            src/main/worker (runner.test.ts)
    logging/           src/main/logging
    analysis-engine/   src/analysis-engine (pure functions; the jobs are tested under domains/analysis/)
    integration/       Top-level suite with no src counterpart: bundles and runs the real worker thread (needs tests/helpers/build-worker.ts)
  shared/              Tests for src/shared (code that runs in both environments)
  frontend/            Vitest (jsdom). Mirrors src/renderer/src (*.test.ts or *.test.tsx); helpers/test-api.ts stubs window.api
  e2e/                 Playwright against the built Electron app, grouped by user-facing area; support/ is plumbing
  perf/                *.perf.ts importer and transcript throughput
  fixtures/            Synthetic Claude Code JSONL files. Never commit real history.
  helpers/             build-worker.ts (bundles the real worker), synthetic-history.ts
```

Run them with `npm test`, `npm run test:e2e`, `npm run test:perf`. See [tests/README.md](../../tests/README.md).

## `docs/`

```
docs/
  README.md            Index and which doc to trust
  product/             Product goals and scope
  architecture/        Architecture.md, Directory_Structure.md (this file), Database.md, history field survey
  features/            <Feature>_Spec.md (intent and acceptance), <Feature>_Implementation.md (from the code)
  issues/              Investigations of specific problems
  process/             Release guide and automation spec
  review/              Dated architecture and database reviews
```

## Where does a new file go?

| You are adding... | Put it in |
| --- | --- |
| An IPC channel | Logic in `src/main/domains/<domain>/`; registrar in `src/main/ipc/<group>.ts` (called from `registerIpc` in `ipc/index.ts`); contract in `src/shared/contract/<domain>.ts` |
| Business logic for an existing feature | `src/main/domains/<domain>/` |
| A new domain | `src/main/domains/<name>/` (one folder, 1 to 10 files), tests in `tests/backend/domains/<name>/` |
| A pure helper that two or more domains need | `src/main/common/` (no DB, no electron). Range logic that reads the database goes in `domains/period/`. |
| A SQL query | `src/main/store/repositories/` (all SQL in `main/`; transactions via `store/transaction.ts`) |
| A table or column | `src/main/store/schema.ts`, then `npm run db:generate` |
| App start, window or shutdown code | `src/main/app/` |
| Background job work | `src/main/worker/` |
| A calculation over stored data | A pure function in `src/analysis-engine/`, plus a job in `src/main/domains/analysis/` |
| A screen | `src/renderer/src/features/<name>/` |
| A generic UI piece (no contract types, no IPC) | `src/renderer/src/components/ui/` |
| A reusable piece that knows the domain (contract types, labels, certainty) | `src/renderer/src/components/domain/` |
| A wrapper over `window.api`, or a hook shared by several screens | `src/renderer/src/data/` |
| App-wide state used by several features (consent, leave guard) | `src/renderer/src/app/providers/` |
| A test | The matching folder under `tests/` (see above) |
| A decision record | `docs/architecture/` (an ADR folder is planned, finding 14) |

## Known gaps (planned, not done)

- About 135 files still import `@shared/ipc-contract` (the barrel) rather than `@shared/contract`; migrating them is optional and can be done gradually.
