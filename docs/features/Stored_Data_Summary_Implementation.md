# Stored-data summary: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#10-source-map). The product spec ([Stored_Data_Summary_Spec.md](Stored_Data_Summary_Spec.md)) states intent only; where the code differs, the code is described (see [Differences from the spec](#9-differences-from-the-spec)). Behaviour not found in code is listed under [Not implemented / non-behaviours](#8-not-implemented--non-behaviours).

## 1. Summary

- The summary is a read-only set of numbers about the local database, shown in the "Stored on this computer" panel on Settings > Data & privacy.
- It is produced by one pure function, `getStoredDataSummary(db, dbPath)`, called by the `data:summary` IPC handler on the **read-only** connection (`readDb`).
- Main enforces consent: only `granted` and `revoked` return data. Revoked is allowed so Settings can show the session count and size still stored. The renderer shows only those two figures while Revoked.
- It returns counts, a byte size and two ISO timestamps. It never returns paths, titles, or message text.
- It is fetched each time the panel mounts or when `granted` or `refreshKey` changes. There is no polling and no push.

## 2. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Main | `src/main/store/repositories/stored-data-summary.ts` `getStoredDataSummary` | Compute all figures. Size from `statSync`, counts from two read-only queries. |
| Main | `src/main/domains/retention/operations.ts` `summarizeStoredData` | Pure handler. Consent gate, then calls `getStoredDataSummary`. |
| Main | `src/main/ipc/index.ts` | Registers `data:summary`: `assertTrusted`, then `withDb(isResetting, ...)`, passing `settings`, `readDb`, `dbPath`. |
| Main | `src/main/ipc/guard.ts` `withDb` | Throws `database_unavailable` while a database reset is in progress. |
| Preload | `src/preload/index.ts` | `data.summary()` invokes `data:summary`. |
| Renderer | `data/ipc.ts` | `ipc.data.summary(): Promise<DataSummaryResult>`. |
| Renderer | `StoredData.tsx` | Fetch, state machine, layout, `formatBytes`. |
| Renderer | `DataPrivacy.tsx` | Mounts `<StoredData refreshKey={refreshKey + changes} />`. |
| Renderer | `Shell.tsx` | Owns `refreshKey`, incremented when a sync run finishes. |
| Renderer | `lib/format.ts` | `formatCount`, `formatDate`. |

The shared type is `DataSummary` / `DataSummaryResult` in `src/shared/contract/data.ts`. `StoredDataSummary` in `summary.ts` has the same fields.

## 3. The figures

All queries are read-only `SELECT`s. No query takes a parameter.

| Field | Computation | NULL / edge handling |
|---|---|---|
| `dbSizeBytes` | `size(dbPath) + size(dbPath-wal) + size(dbPath-shm)`, each from `statSync(path).size` | Any `statSync` error (including a missing file) counts as `0`. Never throws. |
| `sessions` | `COUNT(*)` over `sessions` | `0` for an empty table. |
| `messages` | `SELECT COUNT(*) FROM api_messages` | Counts `api_messages` rows (deduplicated Claude responses), not raw history lines. |
| `sessionsWithoutCost` | Sum of 1 for each session where `measured_cost_micro_usd IS NULL` **and** no row exists in `session_model_costs` with that `session_id` | `COALESCE(..., 0)`, so `0` on an empty table. A session with a cost of `0` is not counted (`0` is not NULL). |
| `sessionsWithoutActivityTime` | Sum of 1 for each session where `ended_at IS NULL AND started_at IS NULL` | `COALESCE(..., 0)`. |
| `oldestActivity` | `MIN(COALESCE(ended_at, started_at))` | `null` when no session has either time. Sessions with neither time are ignored by `MIN`. |
| `newestActivity` | `MAX(COALESCE(ended_at, started_at))` | Same. |

Notes that follow from the queries:

- "Activity time" of a session is `ended_at` if present, otherwise `started_at`. So `oldestActivity` is the oldest of those per-session times, not the oldest `started_at`. In `store-summary.test.ts`, sessions started `2026-01-01`, `2026-03-01` and `2025-12-01` give an oldest of `2026-01-02T00:00:00.000Z` (session `a`'s end), not `2025-12-01`'s start; session `c` ends `2026-02-01`, `a` ends `2026-01-02`, `b` has no end so uses its start `2026-03-01`.
- Min and max compare the stored strings (SQLite text ordering). They are returned as stored, in the same ISO-8601 UTC form the importer writes. The code does not parse or normalise them.
- `messages` is a table-wide count. It is not filtered by session or time, so it is not tied to the activity times above.
- `sessionsWithoutCost` is the same "activity only" notion the dashboard uses (`measured_cost_micro_usd` NULL), minus sessions that have per-model cost rows.

### 3.1 Size source

```mermaid
flowchart LR
    P["dbPath (getDefaultDbPath)"] --> A["statSync(dbPath)"]
    P --> B["statSync(dbPath + '-wal')"]
    P --> C["statSync(dbPath + '-shm')"]
    A -->|"error => 0"| S["sum"]
    B -->|"error => 0"| S
    C -->|"error => 0"| S
    S --> R["dbSizeBytes"]
```

- The store opens in WAL mode (`db.ts`), so recent writes may sit in the `-wal` file. Including `-wal` and `-shm` means the figure matches what is on disk, not just the main file.
- The path is the one main already owns (`dbPath` in `src/main/app/index.ts`). It is used only for `stat` and is not returned.
- The size is of files on disk at the moment of the call. It is not a count of used pages and does not shrink on its own after deletions (the code does not run `VACUUM` here).

## 4. Consent gating

`summarizeStoredData` calls `settings.getConsentState().status` and returns `{ ok: false, error: 'no_consent' }` unless it equals `'granted'` or `'revoked'`. The check is on the derived state, so `outdated` and `not_granted` are refused.

| Consent state | Main `data:summary` | Renderer panel |
|---|---|---|
| `granted` | `{ ok: true, data }` | Requests and shows the figures |
| `not_granted` | `{ ok: false, error: 'no_consent' }` | "Hidden until consent is granted." No request made |
| `revoked` | `{ ok: true, data }` | Requests it, shows only "N sessions (size) are still stored" and `Delete it now` |
| `outdated` | `no_consent` | Same as above (`granted` from `useConsent()` is false) |

The panel title and the line "Everything stays on this device. Counts only: no message text is shown here." render in every state.

Tests: `ipc-retention.test.ts` (`data:summary` is gated: `no_consent`, then ok after grant, then not ok after revoke); `DataPrivacy.test.tsx` "is hidden and not requested when consent was never given" and "when revoked shows only the session count and size".

## 5. Request flow

```mermaid
sequenceDiagram
    participant UI as StoredData.tsx
    participant IPC as ipc.data.summary
    participant M as ipcMain data:summary
    participant G as withDb guard
    participant H as summarizeStoredData
    participant S as getStoredDataSummary
    UI->>IPC: summary()
    IPC->>M: invoke "data:summary"
    M->>M: assertTrusted(event)
    M->>G: withDb(isResetting, handler)
    alt reset in progress
        G-->>IPC: throws "database_unavailable"
        IPC-->>UI: promise rejects
    else normal
        G->>H: summarizeStoredData(settings, readDb, dbPath)
        alt consent not granted
            H-->>UI: "{ ok: false, error: 'no_consent' }"
        else granted
            H->>S: getStoredDataSummary(readDb, dbPath)
            S-->>H: figures
            H-->>UI: "{ ok: true, data }"
        end
    end
```

`summarizeStoredData` and `getStoredDataSummary` are synchronous. The better-sqlite3 calls run on the main thread on the read connection.

## 6. Renderer states

`StoredData` keeps `load: Load` with kinds `loading`, `error`, `ready`. Initial value is `loading`.

```mermaid
stateDiagram-v2
    [*] --> loading
    loading --> ready: "summary ok:true"
    loading --> error: "ok:false, or the promise rejects"
    ready --> ready: "refetch ok (old figures stay until the new ones arrive)"
    ready --> error: "refetch fails"
    error --> ready: "refetch ok"
    note right of loading
        The effect only runs while granted.
        When not granted the view is "hidden",
        which is decided at render time and is not a Load kind.
    end note
```

What the panel shows, in order of precedence:

| Condition | Shown |
|---|---|
| `!granted` | "Hidden until consent is granted." |
| `load.kind === 'loading'` | "Loading" |
| `load.kind === 'error'` | "The stored-data figures could not be loaded." (the `no_consent` result also maps to this, as `r.ok` is false) |
| `ready` | The stat list (below) |

Stat list, in order:

| Label | Value | Note line |
|---|---|---|
| Database size | `formatBytes(dbSizeBytes)` | none |
| Sessions | `formatCount(sessions)` | none |
| Messages | `formatCount(messages)` | none |
| Sessions without a recorded cost | `formatCount(sessionsWithoutCost)` | "A running session has no cost until it ends." |
| Sessions without activity time | `formatCount(sessionsWithoutActivityTime)` | "Retention never removes these." Rendered only when the value is above 0 |
| Oldest activity | `formatDate(oldestActivity)` or "None yet" when `null` | none |
| Newest activity | `formatDate(newestActivity)` or "None yet" when `null` | none |

Formatters:

- `formatBytes`: below 1024 gives `"<n> B"`. Otherwise divides by 1024 per step through KB, MB, GB, TB (TB is the cap; larger values stay in TB). One decimal when the scaled value is below 10, else none (`5 * 1024 * 1024` shows `5.0 MB`). Uses `toFixed`, so it is not locale-aware.
- `formatCount`: `Intl.NumberFormat('en-US')`, thousands separators (`45,000`).
- `formatDate`: `toLocaleDateString('en-US', { dateStyle: 'medium' })` of the ISO string. It converts to the **viewer's local time zone**, so a UTC timestamp near midnight can show as the adjacent day. An unparseable string shows `Not available`.

### 6.1 Refresh triggers

The fetch effect depends on `[granted, refreshKey]`. It has a `stale` flag set in cleanup, so a response that arrives after a newer request or an unmount is ignored.

| Trigger | Mechanism | Result |
|---|---|---|
| Open Settings > Data & privacy | `Shell` renders `DataPrivacy` only on that route, so `StoredData` mounts anew | Starts in `loading`, then fetches |
| A sync run finishes (done, cancelled, error) | `useImportRun` calls `onDone` on a transition from `running` to a finished state; `Shell` does `setRefreshKey(k + 1)`; passed down as `refreshKey` | Refetch |
| Retention saved | `Retention` calls `onChanged()` after a successful save; `DataPrivacy` does `setChanges(n + 1)`; `StoredData` gets `refreshKey + changes` | Refetch |
| Consent toggles | `granted` changes | `false` to `true` fetches; `true` to `false` clears nothing and shows "hidden" |
| Database deleted | The app relaunches (see section 7) | Fresh mount after relaunch |

Not triggers: adding or removing a source, a sync that is still running (no refetch mid-run; figures can be stale until it ends), and the other pages (the panel is unmounted while on them).

`refreshKey + changes` is a sum, so a sync finishing and a retention change are indistinguishable to the panel; either one bumps the value and causes one refetch. Two events that net to the same sum cannot occur because both only increase.

Test evidence: `DataPrivacy.test.tsx` "shorter with sessions needs typed DELETE..." asserts `api.data.summary` was called more than once after a retention save.

## 7. Edge cases and interactions

### 7.1 Edge cases

| Case | Behaviour | Evidence |
|---|---|---|
| Empty database | `sessions`, `messages`, `sessionsWithoutCost`, `sessionsWithoutActivityTime` are `0`; both dates `null` (panel shows "None yet"); size is above 0 (schema pages) | `store-summary.test.ts` first test |
| Running session | No `ended_at`, no cost: counted in `sessionsWithoutCost`. Its `started_at` is used as its activity time | test "counts a running session without cost" |
| Session with a per-model cost row but NULL measured cost | Not counted as without cost | same test (`modelcost`) |
| Session with neither time | Counted in `sessionsWithoutActivityTime`; ignored by oldest/newest | test "counts sessions with no activity time separately" |
| Missing db file at the given path | `dbSizeBytes` is `0`; the counts still come from the open connection | test "sums db, wal and shm sizes" (`plain.db` gives 0) |
| Missing `-wal` or `-shm` | Counted as `0` | same test (30, then 35) |
| `stat` fails for another reason (for example permissions) | Also `0`, silently; nothing is logged | `fileSize` catch block |
| Query error (for example a locked or corrupt database) | `getStoredDataSummary` does not catch; the exception propagates out of the IPC handler, so the invoke rejects and the panel shows the error text | no try/catch in `summary.ts` or `summarizeStoredData` |
| Reset in progress | `withDb` throws `database_unavailable`; the invoke rejects; the panel shows the error text | `guard.ts` |
| Stale response after unmount or newer request | Ignored via `stale` flag | `StoredData.tsx` effect |
| Output contains no paths | JSON of the result contains neither the temp dir nor session `source_path` values | `ipc-retention.test.ts` "returns numbers and timestamps only" |

### 7.2 Interactions with other features

```mermaid
flowchart TD
    C["Consent (granted)"] -->|"gates request and display"| SD["Stored-data summary"]
    SY["Sync finishes"] -->|"Shell refreshKey + 1"| SD
    RT["Retention saved"] -->|"onChanged => changes + 1"| SD
    RT -.->|"sessions deleted, size may not shrink"| SD
    DEL["Delete database"] -->|"relaunch, fresh mount"| SD
    SD -.->|"read only, never writes"| DB[("SQLite readDb")]
```

- **Consent.** Revoking hides the panel and stops requests but deletes nothing. Re-granting mounts nothing new (the panel is still on the page) but flips `granted`, which triggers a fetch. See [Consent_Implementation.md](Consent_Implementation.md).
- **Sync.** The summary only reads. It does not start or stop a sync and does not take a lock. While a sync writes, a read may see a state between batches; the panel refetches when the run finishes.
- **Retention.** Retention previews and deletions are separate code (`previewRetention`, `applyRetention`). The summary shows the effect afterwards via the refetch. The note "Retention never removes these" for sessions without activity time reflects that retention cannot place such sessions against a cutoff; the summary itself does not compute any retention cutoff. Because size is read from files, deleted rows may not reduce `dbSizeBytes` (SQLite keeps free pages and the WAL until checkpoint; the code does not force either). See [Retention_Implementation.md](Retention_Implementation.md).
- **Database deletion.** `DeleteDatabase` ends with a relaunch, so the summary is not refetched in place; the next launch reads the new empty database. During the reset window `withDb` rejects summary calls. See [Database_Deletion_Implementation.md](Database_Deletion_Implementation.md).
- **Dashboard.** Independent code path. Both treat `measured_cost_micro_usd IS NULL` as "no recorded cost", but they do not share a function.

## 8. Not implemented / non-behaviours

- No paths, folder names, session titles, project names or message text are returned or shown.
- No polling, timers, or push updates. No refresh while a sync is running.
- No manual "Refresh" button in the panel.
- No retry button on the error state; the user must revisit the page or trigger a refresh event.
- No distinction in the UI between `no_consent`, a thrown error and a rejected invoke: all show the same error text (and without consent the request is not made at all).
- No logging in the summary path (no log on `stat` failure or query failure).
- No caching: every request re-runs both queries and three `stat` calls.
- No per-source, per-project, per-model or per-table breakdown, and no size of anything but the three database files. `settings.json` and logs are not counted.
- No size forecast, no free-space check, no `VACUUM` or WAL checkpoint.
- The summary does not alter retention, sync or deletion behaviour, and does not feed those dialogs' figures in code. The retention dialog uses its own `retention:preview` count.
- No time-zone setting: dates use the viewer's locale time zone, `en-US` format.
- The panel does not reset to `loading` on refetch; old figures remain visible until the new response lands.

## 9. Differences from the spec

| Spec says | Code does |
|---|---|
| Lists size, sessions, messages, sessions without cost, oldest and newest | Also returns `sessionsWithoutActivityTime` and shows it as an extra stat when above 0 (hidden at 0). The spec does not mention it. |
| Sessions without a recorded cost, "for example, sessions that are still running" | Defined as `measured_cost_micro_usd IS NULL` and no `session_model_costs` row. A running session is the common case, not a special case in the query. |
| Hidden until consent is granted | Matches: main refuses with `no_consent`, and the renderer does not request and shows "Hidden until consent is granted." |
| "Feed the retention and delete dialogs" | The dialogs do not call `data:summary`. Retention uses `retention:preview`; the delete dialog has static text. Only the refetch after a retention save connects them. |
| Spec acceptance notes oldest/newest labels are not asserted in the renderer test | Still true: `DataPrivacy.test.tsx` does not assert the oldest/newest labels. The query values are asserted in `store-summary.test.ts`. |

## 10. Source map

| Concern | File |
|---|---|
| Figures and size | `src/main/store/repositories/stored-data-summary.ts` |
| Consent gate, handler | `src/main/domains/retention/operations.ts` (`summarizeStoredData`) |
| Registration, reset guard | `src/main/ipc/index.ts`, `src/main/ipc/guard.ts` |
| DB path and read connection | `src/main/app/index.ts` (`dbPath`, `readStore`) |
| Channel name and types | `src/shared/contract/data.ts` (`dataSummary: 'data:summary'`, `DataSummary`, `DataSummaryResult`) |
| Preload bridge | `src/preload/index.ts` |
| Renderer client | `src/renderer/src/data/ipc.ts` |
| Panel, `formatBytes` | `src/renderer/src/features/settings/data-privacy/StoredData.tsx` |
| Mount, `refreshKey + changes` | `src/renderer/src/features/settings/data-privacy/DataPrivacy.tsx` |
| Retention trigger | `src/renderer/src/features/settings/data-privacy/Retention.tsx` (`onChanged`) |
| Sync-finished trigger | `src/renderer/src/app/Shell.tsx`, `src/renderer/src/data/useImportRun.ts` |
| Number and date formats | `src/renderer/src/lib/format.ts` |
| Tests, main | `tests/unit/store-summary.test.ts`, `tests/unit/ipc-retention.test.ts` (`data:summary`) |
| Tests, renderer | `src/renderer/src/features/settings/data-privacy/DataPrivacy.test.tsx` ("Stored on this computer", retention refetch) |

### IPC contract

| Channel | Input | Result | Errors |
|---|---|---|---|
| `data:summary` | none | `{ ok: true, data: DataSummary }` or `{ ok: false, error: 'no_consent' }` | Rejects with `database_unavailable` during a reset; rejects on an unhandled query error. Untrusted senders fail `assertTrusted`. |

`DataSummary` fields: `dbSizeBytes`, `sessions`, `messages`, `sessionsWithoutCost`, `sessionsWithoutActivityTime` (all numbers), `oldestActivity`, `newestActivity` (`string | null`).

## 11. Rules for changing it

1. Keep it numbers and timestamps only. Any new field must not carry a path, title, project name or text. Extend the `ipc-retention.test.ts` "numbers and timestamps only" check if the shape changes.
2. Change `StoredDataSummary` (`summary.ts`) and `DataSummary` (`contract/data.ts`) together; the two are separate declarations and TypeScript will not link them for you.
3. Keep the consent check in main (`summarizeStoredData`). Do not rely on the renderer to hide it.
4. Keep queries read-only and run them on `readDb`. Do not write or checkpoint from this path.
5. Keep `fileSize` tolerant: a missing file must count as `0` and never throw.
6. Keep it wrapped in `withDb` so it rejects during a reset rather than touching closed handles.
7. If a new action changes stored data, make it bump the `refreshKey` the panel receives (the `Shell` `refreshKey` or the `changes` counter in `DataPrivacy`), and add a test that the summary is refetched.
8. If you change what "without a recorded cost" or "activity time" means, keep the dashboard definition and the UI notes in step, and update the tests in `store-summary.test.ts`.
9. Add a test per new field in `store-summary.test.ts`, and a renderer assertion in `DataPrivacy.test.tsx`. Update this document and the spec's acceptance table.
10. Run `graphify update .` after code changes.
