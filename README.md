# Cognivo

Local-first Electron app for Claude Code usage intelligence. It reads your local Claude Code history and never sends it anywhere by default.
This repository is a skeleton only: the app shell, IPC, store and test setup exist, but no features yet.

## Prerequisites

- Node.js 20 or newer, with npm (tested on Node 23)
- Git

## Setup

```bash
npm install
```

The `postinstall` script runs `electron-rebuild` to rebuild `better-sqlite3` for Electron's Node version.
`.npmrc` sets `legacy-peer-deps=true` because of a peer-dependency conflict with TypeScript 6.
If the native module ever mismatches Electron, run `npm run rebuild`.

## Commands

| Command               | What it does                                                                     |
| --------------------- | -------------------------------------------------------------------------------- |
| `npm run dev`         | Start the app in dev mode (electron-vite)                                        |
| `npm run build`       | Build main, preload and renderer into `out/`                                     |
| `npm run package`     | Build, then create installers with electron-builder                              |
| `npm run package:dir` | Build, then create an unpacked app directory with electron-builder               |
| `npm test`            | Unit tests (Vitest), run under Electron's Node so `better-sqlite3` keeps one ABI |
| `npm run test:e2e`    | Build, then run Playwright end-to-end tests (needs a display)                    |
| `npm run lint`        | ESLint and Prettier check                                                        |
| `npm run format`      | Prettier write                                                                   |
| `npm run typecheck`   | TypeScript check for the node and web tsconfig projects                          |

## Project layout

```
src/
  shared/           IPC contract shared by main, preload and renderer (no Node/DOM imports)
  main/             Electron main process (Node.js)
    ipc/            IPC handlers
    store/          SQLite access, versioned migrations (migrations/*.sql)
    worker/         Worker thread for heavy jobs
    importer/       Claude Code history import
  preload/          contextBridge API exposed to the renderer
  renderer/         React UI
  analysis-engine/  Pure analysis logic (no I/O)
tests/
  unit/             Vitest unit tests
  e2e/              Playwright end-to-end tests
```

## Database and migrations

The schema lives in `src/main/store/schema.ts` (Drizzle). To change it, edit that file and run `npm run db:generate`.
Until the first official release there is exactly one migration file in `src/main/store/migrations`, regenerated each time, never stacked.

## Development environment variables

Both are ignored in packaged builds.

- `COGNIVO_HISTORY_DIR`: history directory to import instead of `~/.claude/projects`.
- `COGNIVO_USER_DATA_DIR`: Electron userData path (database and settings), e.g. a temp dir for e2e.
- `COGNIVO_LOG_LEVEL`: `error`, `warn`, `info` or `debug` (default `debug` in dev, `info` when packaged).
- `COGNIVO_LOG_TO_FILE`: `1` writes the log file in dev (packaged builds always do).

## Logging

- Location: `<userData>/logs/app.log`: macOS `~/Library/Application Support/Cognivo/logs`, Windows `%APPDATA%/Cognivo/logs`, Linux `~/.config/Cognivo/logs`.
- Format: one JSON object per line with `t`, `level`, `area`, `event` plus numeric, boolean or short code fields.
- Rotation: `app.log` rolls at about 1 MB and keeps 5 files (`app.1.log` ... `app.4.log`).
- Levels: `error`, `warn`, `info`, `debug`; packaged builds log `info` and above unless `COGNIVO_LOG_LEVEL=debug`.
- Privacy: logs never contain prompts, replies, file contents or file paths, only counts and codes, and are never sent anywhere.

## Security defaults

- Renderer runs sandboxed with `contextIsolation: true` and `nodeIntegration: false`.
- Only the typed API from the preload script is reachable from the renderer.
- Strict Content Security Policy (`default-src 'self'`, no remote scripts or styles), set in the main process and in `index.html`.
- The main process blocks outbound requests except the dev server origin, and denies permission requests.
- Navigation away from the app window is prevented.

## Where things live

- IPC contract (single source of truth for channels and payload types): `src/shared/contract/` (one file per domain; `src/shared/ipc-contract.ts` re-exports it)
- Dashboard: `dashboard:get` (`api.dashboard.get(range)`, range is `today|7d|30d|all`, anything else is rejected) returns `DashboardData`, aggregated in main (`src/main/domains/dashboard/`) on a separate read-only connection. Money is integer micro-dollars, NULL means unavailable with a reason, and `ImportRunStatus.lastSyncedAt` (also stored in `settings.json`) tells when the last import finished.
- Adding a migration: create the next numbered file in `src/main/store/migrations/`, for example `0002_<name>.sql`. Migrations are forward-only and each runs in a transaction; the version is stored in `PRAGMA user_version`. The existing file is `0001_init.sql`.

## Dashboard

After consent the app opens on the Overview dashboard (`src/renderer/src/features/dashboard/`). The header (`components/layout/AppHeader`) holds the global range (Today, Last 7 days, Last 30 days by default, All time; remembered in localStorage), the resolved span, a `Sync now` button with progress and "Last synced", and a polite status line. Finishing a sync refetches the dashboard. Unavailable values show "Not available" and a reason, never zero. Tests: `src/renderer/src/features/dashboard/Dashboard.test.tsx` and `tests/e2e/dashboard.spec.ts`.

## Troubleshooting

- `NODE_MODULE_VERSION` mismatch (for example when running tests or the app after changing Node or Electron): run `npm run rebuild`.
- E2E tests fail headless on Linux: run them under a virtual display, for example `xvfb-run npm run test:e2e`.

## Docs

- [Product specification](docs/product/Product_Specification_Overview.md)
- [Technical architecture](docs/architecture/Technical_Architecture.md)
