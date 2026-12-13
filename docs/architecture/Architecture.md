# Architecture

How Cognivo is built today. This describes what is actually in the code.

- Product goals: [Product_Specification_Overview.md](../product/Product_Specification_Overview.md)
- Database: [Database.md](Database.md)

## What the app does

Cognivo is a desktop app that runs on your own computer. It:

1. Reads your Claude Code session history from `~/.claude/projects/**/*.jsonl`.
2. Copies **metrics only** into a local database: token counts, models, tool results, and timings. It never copies prompt or reply text.
3. Works out what the usage cost, using bundled or custom prices.
4. Shows the results in an Overview dashboard, a Projects page (cost and activity per project, with CSV export) and a Sessions list with per-session detail. Users can label sessions (project, task, tags, rating).
5. Shows a session's conversation by reading Claude's own file on demand. That text stays in memory in the main process and is never stored or logged.

Nothing leaves your machine. Nothing is read until you say yes in the consent pop-up, and the backend (not just the window) refuses to read, sync or show stored data without it.

## Background: what Electron is

Cognivo is built with **Electron**. Electron packages a web-style user interface inside a desktop window and gives it access to a full backend language (JavaScript running on Node.js). That lets one codebase use web tools for the screen and normal programming for files and databases.

Electron splits the app into two sides, and this split is the most important idea in the codebase:

| Side | In plain terms | Can do | Cannot do |
| --- | --- | --- | --- |
| **Main process** | The backend. Runs once, behind the window. | Read files, open the database, start helpers | Draw anything on screen |
| **Renderer** | The window. A web page that shows the UI. | Draw the UI, respond to clicks | Touch files, the database, or the network |

The two sides cannot call each other directly. They talk through **messages**, called **IPC** (inter-process communication). This is a deliberate safety rule: the window can only ask the backend for the specific things the backend allows.

Two more pieces make this work:

- **Preload** is a small script that runs before the window loads. It exposes a short, fixed list of functions, `window.api`, that the UI can call. Each function sends a message to the backend.
- **Worker thread** is a helper that runs alongside the main process. Cognivo uses one to read large history files, so the window does not freeze during an import.

## The parts

```mermaid
flowchart LR
    FS[(Your history files<br/>~/.claude/projects)] -->|read only| WK
    subgraph Main[Main process - backend]
        IDX[app/index.ts<br/>starts the app]
        IPC[ipc/<br/>message handlers]
        RUN[worker/runner.ts<br/>starts and stops imports]
        DASH[domains/dashboard/<br/>builds dashboard numbers]
        SES[domains/sessions/<br/>list, detail, calls, labels]
        PROJ[domains/projects/<br/>per-project figures, CSV export]
        TR[domains/transcript/<br/>reads one file on demand]
        PRC[domains/pricing/<br/>bundled and custom prices]
        DB[(SQLite database<br/>cognivo.db)]
        IDX --> IPC
        IPC --> RUN
        IPC --> DASH
        IPC --> SES
        IPC --> PROJ
        IPC --> TR
        IPC --> PRC
        DASH -->|read only| DB
        SES -->|read; labels write| DB
        PROJ -->|read only| DB
        PROJ -->|writes the CSV the user chose| CSV[(CSV file)]
        TR -->|read only| FS
    end
    subgraph Worker[Worker thread - helper]
        WK[import-worker.ts<br/>reads and parses history]
        ENG[analysis-engine<br/>prices and totals]
        WK --> ENG
    end
    RUN -->|starts, can cancel| WK
    WK -->|progress and results| RUN
    WK -->|writes| DB
    ENG -->|writes| DB
    subgraph Preload[Preload - the bridge]
        API[window.api]
    end
    subgraph Renderer[Renderer - the window]
        UI[screens and components]
    end
    UI --> API
    API <-->|messages| IPC
```

| Part | Folder | Job |
| --- | --- | --- |
| Main process | `src/main/` | Files, database, starting the import |
| Worker thread | `src/main/worker/` | Heavy import work, using its own database connection |
| Preload | `src/preload/` | Exposes `window.api`, nothing more |
| Renderer | `src/renderer/` | Draws the UI |
| Shared | `src/shared/` | Types, the message list, and model-id normalisation. Used by every side. |
| Analysis engine | `src/analysis-engine/` | Pure calculations over plain records. No database, file or clock access. The jobs in `main/domains/analysis/` load the data and store the results. |

## Folder map

```
src/
  shared/              Message contract, log types, model ids (used by every side)
  main/                Layers: app -> ipc -> domains -> store (see Directory_Structure.md)
    app/               index.ts (app start: single-instance lock, security rules, window, shutdown),
                       boot.ts (opens the database or reports a recovery code),
                       context.ts (owns the connections, runner and reset flag), quit.ts, unsaved-guard.ts
    ipc/               Transport only: one registrar per channel group (check sender, parse, call a domain, return)
    domains/           Business logic, one folder per domain
      importer/        Finds history files and imports them in batches
        parser/        The only code that knows the Claude Code file format
      dashboard/       Read-only queries behind the Overview; range.ts is shared with sessions and projects
      projects/        Projects list, detail and CSV export (read-only figures)
      sessions/        Sessions list, detail, calls, turn figures, labels and bulk edit
      transcript/      Builds a session's readable transcript from Claude's file (memory only, cached)
      pricing/         Bundled price list (resources/pricing.json) plus custom prices from settings
      settings/        settings.json: consent, sources, retention, custom prices, last sync time
      sources/         Path rules (resolve, validate), status of each source, default source
      retention/       Session-level retention: cutoff, preview, delete pass
    store/             Database: schema.ts, connection.ts, migrate.ts, reset.ts, migrations/*.sql,
                       transaction.ts, repositories/ (activity, api-messages,
                       ids, import-writer, labels, projects, rollups, session-labels, session-list,
                       sessions, source-files, stored-data-summary)
    worker/            The helper thread (import-worker.ts), its runner (runner.ts) and message types
    logging/           Logger that never records private content
  preload/index.ts     The window.api bridge
  renderer/src/
    main.tsx, App.tsx  Start the UI. App asks main for the boot state first: recovery screen or the app.
    app/               Shell.tsx (renders the current page), nav.ts (sidebar and routes), period control;
                       providers/ (ConsentProvider, LeaveGuard)
    features/          One folder per screen: dashboard/ (Overview), projects/ (list, detail/), sessions/ (list, detail/, bulk/), consent/, recovery/,
                       settings/ (labels, data-privacy, sources-sync, pricing, diagnostics)
    components/        Reusable pieces: ui/, charts/, layout/
    lib/               ipc.ts (the only file that calls window.api), shared hooks (useImportRun, useLabels), formatting
    styles/            tokens.css, themes (light and dark), base and primitives
  analysis-engine/     price-messages, session-metrics, usage-rollup, turn-assignment, skill-attribution (all pure)
  domains/analysis/    price-job, session-metrics-job, usage-rollup-job, recompute-stale, reprice (load, compute, store)
resources/pricing.json Bundled price list
tests/
  backend/  frontend/  e2e/  perf/  fixtures/  helpers/
```

## How a run works

### 1. Startup

1. `src/main/app/index.ts` starts logging, installs the crash handler and makes sure only one copy of the app runs at a time.
2. When Electron is ready, the app:
   - applies security rules to the window,
   - opens the settings file,
   - opens the database through `openDatabaseOrRecover()` (`src/main/app/boot.ts`), which never throws. It checks the schema version **before** any pragma, applies pending schema updates, and opens a **second, read-only** connection for the dashboard,
   - on success, creates the import runner and registers every message handler,
   - on failure, enters **recovery**: only the boot and recovery messages (plus logging and settings that need no database) are registered, and no import starts.
3. The import runner starts, but only if consent is granted (and at least one source exists).
4. The window loads: the dev server in development, or the built file `out/renderer/index.html` otherwise. A window always opens.
5. The renderer calls `app:boot` first. `ok` shows the app. `recovery` shows the recovery screen with one of three codes: `cannot_open`, `migration_failed`, `newer_version` (the database was written by a newer app). "Reset" (all codes) deletes only the database files and relaunches. "Quit" is offered for `newer_version` only. Error text and paths never reach the window, only the code.

If the uncaught-exception handler fires, it logs, waits up to about 1 second for the runner, closes both database connections and exits with code 1.

### 2. Consent and import

```mermaid
sequenceDiagram
    participant UI as Window (renderer)
    participant M as Backend (main)
    participant W as Helper (worker)
    participant DB as Database
    UI->>M: Consent state?
    M-->>UI: not_granted
    UI->>M: I consent
    M->>M: Save consent (no sync starts)
    UI->>M: Complete setup (first source)
    M->>M: Save source, start the runner
    M->>W: Start import (database path, list of source folders, retention cutoff, cancel flag)
    loop about every 200 ms
        W-->>M: Progress
    end
    W->>DB: Save data in batches, with checkpoints
    W->>DB: Price messages, recalculate session metrics and usage rollup
    W->>DB: Retention: delete sessions older than the cutoff
    W->>DB: Give new sessions their default project label
    W-->>M: Done (counts)
    M->>M: Save the last sync time
    UI->>M: Import status? (asked every 1 second, only while a sync runs)
    M-->>UI: Status, progress, summary
    UI->>M: Give me dashboard numbers for this range
    M-->>UI: Dashboard data
```

Key points:

- **The import never runs on the window's thread**, so the UI stays responsive.
- **It can be cancelled.** The runner sets a shared flag, and the worker checks it between batches. Progress is saved as it goes, so the next run picks up where the last one stopped.
- **Withdrawing consent cancels a running import** and hides stored data. It deletes nothing.
- **A sync starts only** at app start, on "Sync now", and once after first-time source setup. Granting again, or adding, removing or editing a source, only shows a "Sync now" prompt (`sourcesChangedSinceSync`).
- **Consent states** are `not_granted`, `granted`, `revoked` and `outdated` (granted under an older policy version, derived). The main process gates `dashboard:get`, `data:summary`, `sources:list`, `sources:completeSetup`, `sessions:*`, `projects:*`, `transcript:*` and sync on `granted`; they answer `no_consent` otherwise. Settings, consent, retention, diagnostics, database delete and boot messages work in every state.
- **Quitting is orderly.** On quit, the worker is cancelled, the app waits up to 3 seconds, then both database connections close.

### 3. Sources and import

`settings.json` holds a list of sources, each the `.claude` folder the user entered (default `CLAUDE_CONFIG_DIR`, else `~/.claude`; `COGNIVO_HISTORY_DIR` overrides it in dev and e2e). `src/main/domains/sources/` has one pure `resolveSourceRoot` that finds the folder actually read (`<path>/projects`, or the path itself), plus validation (duplicate, nested, missing, unreadable, no history) and a per-source status. The importer receives `sources: string[]` (resolved folders, a snapshot taken at sync start), discovers files in each, and de-duplicates by file path. A session found under two sources is stored once (`sessions.session_id` is the key). A missing source is skipped with a log code and is not an error. A source file that Claude has since deleted is never read again; its stored data stays until retention removes it.

### 4. Retention

`retention.days` in `settings.json` (`null` = Forever). The cutoff is derived (`now - days`) and never stored. During import a file whose mtime is before the cutoff is skipped (counted in `filesExcluded`), and a parsed session whose last activity is before it is deleted again. After every sync, and when the setting is saved, `src/main/domains/retention/` deletes whole sessions whose `COALESCE(ended_at, started_at)` is older than the cutoff, together with their `source_files` rows (found through `source_files.session_id`), in chunks. Lengthening the period needs no clean-up: the files have no rows, so the next sync imports those still on disk. Shortening needs a typed `DELETE` confirmation, which main re-checks. Saving while a sync runs cancels and awaits the sync first.

### 5. Delete database

`database:delete { confirm: 'DELETE' }` runs `resetDatabase()` (`src/main/store/reset.ts`; the recovery reset uses the same function):

1. Mark the app as resetting, so database channels (wrapped in `withDb`) reject with `database_unavailable`.
2. Cancel the sync and wait for the worker to exit (`sync_still_running` if it does not).
3. Close both database handles.
4. Delete `cognivo.db`, `-wal` and `-shm`. Settings, logs and Claude's folders are never touched. If deletion fails, the handles stay closed and the app must be restarted.
5. `app.relaunch()` and exit. The startup sync then rebuilds data inside the retention period. `app.relaunch()` is unreliable under `npm run dev`.

### 6. Reading the dashboard

### 7. Pricing, sessions and transcripts

- **Pricing.** `pricing/service.ts` merges the bundled list with custom prices from settings and validates them (the window is never trusted). The runner snapshots the effective prices when a run starts. When prices change, `pricing:recalculate` starts a worker job that re-prices every stored message from stored tokens (`domains/analysis/reprice.ts`), one transaction per session. It never re-reads history files.
- **Sessions.** `sessions:*` handlers read the stored data and the cached `session_metrics`, so the list sorts and pages without aggregating. They also write the user's labels (`sessions:update`, `sessions:bulk-update`, `labels:*`). Like the dashboard, they answer `no_consent` without consent.
- **Transcript.** `transcript:*` handlers locate Claude's own file from paths already in the database (never from the window), build the readable turns in memory, and cache the last two. Figures and costs still come from the database.

### 8. Reading the dashboard

The window asks for one period: a preset (`{ range: 'today' | '7d' | '30d' | 'all' }`) or a custom span of whole local days (`{ range: 'custom', from: 'YYYY-MM-DD', to: 'YYYY-MM-DD' }`, inclusive). For a custom span the backend rejects anything that is not two real calendar days with `from <= to` and `from` not after today, and clamps a future `to` to today. A one-day span uses hourly buckets, up to 120 days daily, and longer spans weekly. The backend checks the period, runs the queries on the read-only connection (`src/main/domains/dashboard/dashboard.ts`), and sends back one `DashboardData` object. The window never sees SQL or raw rows. The Projects page sends the same selection to `projects:list` and `projects:detail`; the range, bucket, previous-period and cost-reason helpers live in `src/main/domains/dashboard/range.ts` and are shared.

## How the parts talk

`src/shared/contract/` is the single list of messages, with one file per domain (`sessions.ts`, `pricing.ts`, `labels.ts` and so on). `contract/index.ts` assembles them into one `IPC_CHANNELS` and one `Api`. `src/shared/ipc-contract.ts` re-exports that folder, so `@shared/ipc-contract` stays the one import path. It defines:

- the message names (`IPC_CHANNELS`):

  | Group | Messages |
  | --- | --- |
  | App | `app:ping`, `app:boot`, `app:quit`, `log:write` |
  | Consent | `consent:get`, `consent:grant`, `consent:revoke` |
  | Import | `import:status`, `import:start` |
  | Dashboard and data | `dashboard:get`, `data:summary` |
  | Projects | `projects:list`, `projects:detail`, `projects:export` |
  | Sessions | `sessions:list`, `sessions:get`, `sessions:update`, `sessions:bulk-update`, `sessions:calls`, `sessions:turn-figures`, `sessions:subagent-descriptions` |
  | Transcript | `transcript:turns`, `transcript:turn`, `transcript:find` |
  | Labels | `labels:list`, `labels:add`, `labels:rename`, `labels:delete` |
  | Pricing | `pricing:get`, `pricing:setRates`, `pricing:resetModel`, `pricing:resetAll`, `pricing:recalculate` |
  | Sources | `sources:default`, `sources:list`, `sources:browse`, `sources:add`, `sources:remove`, `sources:completeSetup` |
  | Retention | `retention:get`, `retention:preview`, `retention:save` |
  | Database and recovery | `database:delete`, `recovery:reset`, `recovery:quit` |
  | Diagnostics | `diagnostics:info`, `diagnostics:reveal` |

- the request and response types for each one
- the `Api` shape that the preload must provide and the UI can use

All three sides import this one file. If a message is changed on one side only, the code will not compile. To add a message:

1. In the domain's file under `src/shared/contract/` (a new domain gets its own file), add the channel name to its `*Channels` object, the response types, and a member on its `*Api` interface. If the message carries input, add a zod schema for it to the matching `src/shared/contract/<domain>.schema.ts` and take the request type from it (`export type { X } from './<domain>.schema'` in the slice, so the preload only ever sees a type). A new domain file is also added to the spreads in `contract/index.ts`. Constants that other code needs at runtime (limits, option lists) go in `src/shared/<domain>.ts`, and `contract/index.ts` re-exports them.
2. Write the logic in the domain (`src/main/domains/<domain>/`), with its queries in `src/main/store/repositories/`. It takes already-validated data, or `unknown` when a bad request has to become a typed result such as `invalid_input` or after a consent check. Validate with the schema through `parseInput` or `parseOrThrow` (`src/shared/parse-input.ts`, re-exported by `ipc/guard.ts`). Keep it free of `electron` imports so it is unit-testable.
3. Register it in `src/main/ipc/<group>.ts` with the `handle` function it receives: `handle(IPC_CHANNELS.x, { parse?, db, after? }, (input) => domainCall(input, deps))`. `handle` is built once in `ipc/index.ts` (`createHandle`) and always runs `assertTrusted` first, then `parse`, then the reset guard. Registrars never see `ipcMain`, so a channel cannot skip the sender check. Set `db: true` when the handler uses a database handle: it then rejects with `database_unavailable` during a reset. Use `after` to log the settled result. A new group is one registrar file plus one line in `registerIpc`. Leave `parse` out when the handler must check consent first (a missing consent answers `no_consent`, not an invalid-input error).
4. Implement it in `src/preload/index.ts`. TypeScript will error until you do, because `api: Api` must be complete.
5. Add a wrapper in `src/renderer/src/data/ipc.ts`.
6. Test the domain function in `tests/backend/domains/<domain>/` (see `consent.test.ts` for the pattern). `tests/backend/ipc/register.test.ts` already checks that every channel is registered, refuses an untrusted sender, and rejects during a reset only when `db: true`. Add the channel to its `DB_CHANNELS` list if it uses a database.

Do not send huge payloads or class instances over IPC; arguments are copied with the structured clone algorithm, so use plain data.

## Safety rules

- The window runs in a sandbox, and it cannot use Node.js directly. It can only call `window.api`.
- A strict content policy blocks outside scripts and styles.
- The backend blocks all outside network requests. Only local files and the dev server are allowed.
- The backend refuses all permission requests (camera, location, and so on).
- The window cannot navigate to another page or open new windows.
- Every message handler checks who sent the message and validates the input against its zod schema (`src/shared/contract/<domain>.schema.ts`). Unknown input is checked before it is used. A bad request throws a fixed message that never repeats the input, or returns the channel's own coded result (sources, retention and database). Rules that need a clock, the file system or the database stay in the domain, after the schema.
- Logs contain only counts and short codes. They never contain prompts, replies, file contents, or file paths. One narrow exception: a failed file logs `import.file_failed` with an error code and a strictly redacted `err_message` (no paths, no line numbers, no quoted text). Per-run `import.lines_skipped` logs counts only.
- Tool events store a hash of each file path (`tool_events.file_path_hash`). Session working directories and failed-file paths (`source_files.last_error`) are stored in full in the local database and shown only in the app.
- The window never supplies a path that main reads or writes. Folder choice (`sources:browse`), the CSV save location (`projects:export`) and "reveal logs" run in main.
- `projects:export` is the only place the app writes a file outside its data folder: main writes the CSV to the path the user picked in a save dialog (`showSaveDialog` in `ipc/index.ts`, default folder Downloads). The dialog and the write are injected into the domain (`ProjectExportDeps`), like the Sources folder dialog. The export writes no log entry.

## Boundaries enforced by lint

`eslint.config.js` turns the layer rules into errors, so `npm run lint` fails on a regression:

- The renderer cannot import `electron`, `better-sqlite3`, Node built-ins, `main/`, `analysis-engine/` or `preload/`. Only `renderer/src/data/ipc.ts` may touch `window.api`.
- `src/shared/` cannot import Node, Electron, SQLite, `main/` or the renderer, and cannot use `process`, `Buffer`, `__dirname` or `require`.
- Only `*.schema.ts` files may import `zod`. The preload and the renderer may import types from them but never load them or `zod`, because the sandboxed preload cannot load packages. After a build, `out/preload/index.js` should require only `electron`.
- `src/analysis-engine/` cannot import Electron, Node built-ins, `main/` or the renderer. It cannot import `better-sqlite3` at all.
- Only `main/app/index.ts`, `main/ipc/index.ts` and `main/logging/main-logger.ts` may import `electron`.
- `main/domains/` is logic only: it cannot import `electron`, `main/ipc/`, `main/app/` or `main/worker/`.
- Domains do not import each other sideways. Each folder has a list of domains it must not import (`sidewaysForbidden` in `eslint.config.js`): for example `sessions` cannot import `dashboard`, `projects` or `transcript`, `importer` cannot import `retention`, and `settings` cannot import `transcript`. Shared pure helpers go in `main/common/`; shared range logic that reads the database goes in `main/domains/period/`. The allowed edges are listed in [Directory_Structure.md](Directory_Structure.md).
- Code outside a domain imports it only through its `index.ts` (a pure barrel of the public API), never a file inside it. The one exception is `@main/domains/importer/parser`, the format-aware sub-entry. Tests may deep-import. Inside a domain, files import each other directly, never `./index`.
- `main/common/` holds pure helpers only: it cannot import `electron`, `main/store/`, `main/domains/`, `main/ipc/`, `main/app/` or `main/worker/`.
- `main/ipc/` cannot import `main/store/repositories/`; it calls a domain. No file is exempt.
- Files in `main/ipc/` cannot import each other. Shared handler helpers and the `Handle` type go in `ipc/guard.ts`. `ipc/index.ts` is the only file that composes them, and the only one that calls `ipcMain.handle`.
- SQL (`prepare`, `transaction`, or `exec` with a string) belongs in `main/store/`. No file is exempt.
- Domains open transactions only through `main/store/transaction.ts` (`inTransaction`, `transactional`). Nested calls are savepoints, and a throw rolls back. The domain decides where the boundary sits.

If you move a layer's folders, update the globs in `eslint.config.js` in the same change.

Path aliases: `@shared`, `@main` and `@engine` (`src/analysis-engine`) are defined in `tsconfig.node.json`, `electron.vite.config.ts`, `vitest.config.ts`, `vitest.perf.config.ts` and `tests/helpers/build-worker.ts`. Add a new alias to all of them.

## Data rules

Full detail is in [Database.md](Database.md). In short:

- **Imported data is a copy of your history.** **Derived data** is calculated from it and can be rebuilt at any time.
- **Blank means unknown, never zero.** If a value cannot be worked out, it is stored as NULL and shown as "Not available". Costs are calculated from token usage at API list prices, so they are labelled `estimated`. Token counts and activity counts read from the history are `measured`. The only other label is `inferred`.
- **Money is stored in whole micro-dollars** (millionths of a dollar) to avoid rounding errors from decimal numbers.
- **Anything about the Claude Code file format lives in `domains/importer/parser/` only.** See [Claude_Code_History_Fields.md](Claude_Code_History_Fields.md).

## Where to put new code

| You are adding... | Put it in |
| --- | --- |
| A new message between window and backend | `shared/contract/<domain>.ts`, `main/ipc/`, `preload/index.ts`, `renderer/src/data/ipc.ts`. Decide whether it needs consent; database-touching handlers set `db: true` |
| A new table or column | `main/store/schema.ts`, then run `npm run db:generate` (pre-release: this rewrites `0000_init.sql`; old local databases must be deleted) |
| A new number calculated from imported data | A pure function in `analysis-engine/`, called from a job in `domains/analysis/` (`recompute-stale.ts` runs the jobs) |
| Support for a new history field | `domains/importer/parser/` first, then `domains/importer/import.ts` |
| A read-only query for a screen | `main/domains/sessions/`, `main/domains/dashboard/` or `main/domains/projects/` (takes a db handle), exposed through `main/ipc/` |
| A new screen | `renderer/src/features/<name>/` (`index.ts` exports the page). Add the route in `app/nav.ts` and render it in `app/Shell.tsx` |
| A piece used by one screen only | Inside that feature folder (`features/sessions/detail/`, `features/sessions/bulk/`) |
| A data hook for one screen | `features/<name>/use<Thing>.ts` |
| A hook used by several screens | `renderer/src/data/` (like `useImportRun`, `useLabels`) |
| A reusable UI piece (no data, no IPC, no contract types) | `renderer/src/components/ui/`; domain-aware pieces in `components/domain/`; charts in `components/charts/`; page frame in `components/layout/` |
| Colors, spacing, fonts | `renderer/src/styles/tokens.css` and `themes/`, never hard-coded in components |
| Code shared by main and renderer | `src/shared/` (no Node or DOM imports) |
| Tests | `tests/backend/<area>/` (mirrors `src/main`, domains under `domains/`), `tests/frontend/<area>/`, `tests/e2e/`. Sample history goes in `tests/fixtures/` |
| How cost is read | `main/domains/importer/parser/index.ts` (`parseCostState`) and `main/domains/dashboard/dashboard.ts` (`allocateCost`) |

Rule of thumb: the renderer only calls `data/ipc.ts`; only `main/ipc/` registrars call into `main/*` logic; only the worker writes imported and derived tables.

## End-to-end walkthrough: "Sync now" to new numbers on Overview

```mermaid
flowchart TB
    A[SyncButton click] --> B[data/useImportRun.ts]
    B --> C[data/ipc.ts importStart]
    C --> D[preload window.api.import.start]
    D -->|import:start| E[main/ipc/import.ts]
    E --> F[worker/runner.ts<br/>consent, sources, prices snapshot]
    F -->|spawns| G[worker/import-worker.ts]
    G --> H[domains/importer/ + parser/<br/>write imported tables]
    H --> I[domains/analysis/recompute-stale.ts<br/>write derived tables]
    I --> J[retention, default labels]
    J -->|done| F
    B -.->|import:status every 1 s| E
    B -->|run finished, refreshKey changes| K[useDashboard.ts]
    K -->|dashboard:get| L[main/ipc/dashboard.ts]
    L --> M[domains/dashboard/dashboard.ts<br/>read-only SQL]
    M --> N[Overview sections render]
```

| # | Step | Where |
| --- | --- | --- |
| 1 | The click calls the shared run hook, which calls the one IPC wrapper | `components/ui/SyncButton.tsx`, `data/useImportRun.ts`, `data/ipc.ts` |
| 2 | Preload forwards it as an `import:start` message | `preload/index.ts` |
| 3 | `handle` checks the sender (`assertTrusted`) and the reset guard, and the registrar asks the runner to start | `main/ipc/index.ts` (`createHandle`), `main/ipc/import.ts` |
| 4 | The runner checks consent, resolves source folders, snapshots prices and retention, and starts the worker | `main/worker/runner.ts` |
| 5 | The worker opens its own database connection, finds files, parses lines and saves in batches with checkpoints (`source_files.bytes_read`) | `worker/import-worker.ts`, `domains/importer/import.ts`, `domains/importer/parser/` |
| 6 | It prices messages and rebuilds `session_metrics` and `usage_rollup` for the touched sessions | `domains/analysis/recompute-stale.ts` |
| 7 | It deletes sessions past the retention cutoff and gives new sessions a default project label | `main/domains/retention/`, `main/domains/sessions/labels.ts` |
| 8 | The worker posts `done`. The runner stores the last sync time, and `import:status` returns it | `worker/runner.ts`, `settings/settings-store.ts` |
| 9 | While the run is active, the hook asks for status every second and shows progress. When it finishes, the screens reload | `data/useImportRun.ts`, `app/Shell.tsx` (`refreshKey`) |
| 10 | The dashboard hook sends `dashboard:get` with the period. Main validates it, checks consent, and runs read-only SQL over `usage_rollup` | `features/dashboard/useDashboard.ts`, `main/ipc/dashboard.ts`, `main/domains/dashboard/dashboard.ts` (`getDashboard`) |
| 11 | One `DashboardData` object comes back and the sections draw it | `features/dashboard/sections/` |

The Sessions page follows the same path from step 9 on: `useSessionList` calls `sessions:list`, `main/sessions/queries.ts` reads `sessions` plus `session_metrics`, and the detail page adds `transcript:*` calls that read Claude's own file on demand. The Projects page does too: `useProjectList` and `useProjectDetail` call `projects:list` and `projects:detail` (`main/ipc/projects.ts`, then `main/domains/projects/`), which read `usage_rollup`, `sessions` and the label tables on the read-only connection.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the app in development mode, with live reload |
| `npm run build` | Builds the three sides into `out/` |
| `npm run package` | Builds and creates installers in `release/` |
| `npm test` | Runs the unit tests (`test:backend` and `test:frontend` run one half) |
| `npm run db:generate` | Generates SQL migrations from `schema.ts` |
| `npm run test:e2e` | Builds, then runs end-to-end tests in a real window |
| `npm run typecheck` | Checks types for both TypeScript configurations |

Packaging note: the database library and the worker file are unpacked from Electron's archive at install time, because they cannot run from inside it. The backend finds the unpacked worker path automatically.
