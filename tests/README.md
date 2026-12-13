# Tests

| Folder      | Runner                           | Covers                                                         |
| ----------- | -------------------------------- | -------------------------------------------------------------- |
| `backend/`  | Vitest, project backend          | Electron main process, importer, store, analysis engine (pure) |
| `frontend/` | Vitest, project frontend (jsdom) | Renderer components, features, hooks                           |
| `e2e/`      | Playwright + Electron            | The built app, grouped by user-facing area                     |
| `perf/`     | Vitest perf config               | Importer throughput (`*.perf.ts`)                              |
| `fixtures/` | -                                | Shared synthetic JSONL history files                           |
| `helpers/`  | -                                | Shared backend helpers (worker bundling, synthetic history)    |

## Where a new test goes

- Backend: `tests/backend/<area>/<name>.test.ts`, where `<area>` matches the folder in `src/main`
  (domains live under `domains/<domain>/`) or `analysis-engine`. Tests for `src/shared` go in `tests/shared/`. Anything that bundles and runs the real worker goes in `integration/`, a top-level suite with no `src` counterpart that needs `tests/helpers/build-worker.ts`.
- Frontend: `tests/frontend/<path under src/renderer/src>/<Component>.test.tsx` (or `.test.ts` for code without JSX). Mirror the source
  path. Import renderer code with `@renderer/...` and shared types with `@shared/...`.
  Shared test doubles (the `window.api` stub) live in `frontend/helpers/test-api.ts`.
- E2E: `tests/e2e/<area>/<name>.spec.ts`. Import plumbing from `../support` (temp dirs, launching
  the app, database reads). `support/` is never collected as tests.
- Keep fixtures synthetic; never commit a real Claude Code history file.

## Running

```bash
npm test             # backend + frontend (Vitest, under Electron's Node for better-sqlite3)
npm run test:backend
npm run test:frontend
npm run test:e2e     # builds the app, then runs Playwright against it
npm run test:perf    # importer performance
npm run typecheck    # includes tests/backend, tests/helpers, tests/frontend
```

Run one file with `npm test -- tests/backend/store/connection.test.ts`.
