# Sync: implemented flow reference

Scope: what the code in this repo does today for **Sync only**: the import runner, its worker thread, run states, start triggers, cancel and shutdown, stamping, and the renderer side. Source management (paths, validation, add, remove, the source list) is in [Sources_Implementation.md](Sources_Implementation.md) and is not repeated here. Consent rules are in [Consent_Implementation.md](Consent_Implementation.md). Product intent is in [Sync_Spec.md](Sync_Spec.md); where the code differs, the code is described and the difference is listed in [Differences from the spec](#15-differences-from-the-spec). Every statement is backed by a file in the [Source map](#16-source-map).

## 1. Summary

- A **sync** is one run of the import worker (a `worker_threads` Worker) over the resolved read folders of all saved sources. The runner (`src/main/worker/runner.ts`) keeps the run state in memory; the renderer polls it.
- Only one run at a time. The run uses a snapshot of the sources taken at start.
- A sync starts only from: app startup, "Sync now" (`import:start`), and first-run `sources:completeSetup`. Adding, removing or validating a source, and granting or re-granting consent, never start one.
- A start is refused unless consent status is exactly `granted`.
- The worker imports, then recomputes stale derived data, then applies retention, and only then reports `done`.
- A run can be cancelled only by code paths in main: consent revoke, consent no longer granted at a progress message, and `shutdown()`. There is no cancel button and no `import:cancel` channel.
- Import is idempotent and resumable: a rerun reads nothing it already stored, and a cancelled run resumes from its checkpoints.
- Run status is memory only. After a restart it starts as `idle`.

## 2. Data

### 2.1 Run status (`ImportRunStatus`, `src/shared/contract/import.ts`)

| Field | Meaning |
|---|---|
| `state` | `idle`, `running`, `done`, `error`, `cancelled` |
| `progress` | `{ filesDone, filesTotal, bytesDone, bytesTotal }` or `null` |
| `summary` | counts only (`filesSeen`, `filesImported`, `filesSkipped`, `filesFailed`, `filesExcluded`, `sessions`, `apiMessages`, `toolEvents`, `turns`, `errorLines`, `durationMs`) or `null` |
| `error` | message string only, or `null` |
| `lastSyncedAt` | ISO time of the last run that ended `done`, or `null`. Held by the runner, loaded from settings when the runner is created |
| `sourcesChangedSinceSync` | added by `getImportStatus` from settings on every `import:status` call; the runner never reports it |

`summary.sessions`, `apiMessages`, `toolEvents`, `turns` are the number of distinct keys seen in this run, so rerunning the same data reports the same counts. `summary` is `null` for `error` and `idle`.

### 2.2 Settings fields used (`src/main/domains/settings/settings-store.ts`)

| Field | Use by Sync |
|---|---|
| `lastSyncedAt` | global; written on every `done`; read once at runner creation |
| `sources[].lastSyncedAt` | stamped on `done` (see 10) |
| `sourcesChangedSinceSync` | cleared on `done` when the source list did not change during the run (see 10); never read by the runner |
| `retention.days` | read at each start and passed to the worker (`null` = Forever) |

## 3. Components

| Layer | Piece | Role |
|---|---|---|
| Main | `worker/runner.ts` | Start gating, worker lifecycle, status relay, stamping, cancel, shutdown |
| Main | `worker/import-worker.ts`, `worker/messages.ts` | Worker entry and message types |
| Main | `importer/import.ts` | File discovery, checkpoints, idempotent upserts, cancel polling, retention cutoff, cost-state |
| Main | `ipc/import.ts` | `getImportStatus`, `handleImportStart` |
| Main | `ipc/index.ts` | Registers `import:status` (not wrapped) and `import:start` (wrapped in `withDb(isResetting, ...)`) |
| Main | `index.ts` | Builds the runner, startup `runner.start()`, dev override, quit shutdown |
| Renderer | `data/useImportRun.ts` | Polling, `start()`, start-problem text, `onDone` |
| Renderer | `components/ui/SyncButton.tsx` | Button plus status line |
| Renderer | `app/Shell.tsx` | The single `useImportRun`; Overview header button, banners, `refreshKey` |
| Renderer | `features/settings/sources-sync/SourcesSync.tsx` | Sources and sync page status, prompt, start-problem banner |

## 4. Run states

```mermaid
stateDiagram-v2
    [*] --> idle: app start (nothing persisted)
    idle --> running: start accepted, worker created
    done --> running: start accepted
    cancelled --> running: start accepted
    error --> running: start accepted
    done --> idle: start refused no_sources
    cancelled --> idle: start refused no_sources
    error --> idle: start refused no_sources
    running --> done: worker done, summary.cancelled false
    running --> cancelled: worker done, summary.cancelled true
    running --> error: worker error message, worker error event, or exit before a result
    idle --> error: no worker factory, or spawn threw
    done --> error: no worker factory, or spawn threw
    note right of running
        cancel() only sets a shared flag.
        The state stays running until the worker posts done.
    end note
```

- Refusals other than `no_sources` leave the state untouched. `no_sources` calls `set({ ...IDLE })`, which resets a previous `done`, `error` or `cancelled` state to `idle` (progress, summary and error cleared; `lastSyncedAt` kept).
- No worker factory (`deps.createWorker` and `workerPath` both absent) or a throwing spawn sets `state: 'error'` and **still returns `{ started: true }`**. The error text is `Import worker unavailable` or the thrown message (`Import failed` if not an `Error`). No worker is active in these cases.
- `running` is entered with `progress: null, summary: null, error: null`.
- Progress messages set `{ ...current, state: 'running', progress }` (only while not yet settled).
- The first result wins (`settled` guard in `finish`). A normal `done` followed by exit code 0 does not become an error. An `exit` with no earlier result becomes `error` with `Import worker stopped unexpectedly (code N)`.
- On `done`, `cancelled` and `error` the last `progress` is kept (`progress: current.progress`).
- `active` is cleared and `whenIdle()` resolves only on the worker `exit` event, so a new start is refused (`already_running`) until the exit, even after the state is already `done`.

## 5. Start

### 5.1 Triggers

| Trigger | Code | Notes |
|---|---|---|
| App startup | `index.ts` calls `runner.start()` once after `registerIpc`, before `createWindow()` | Return value ignored. Refusals are silent. Not called in recovery boot (no runner exists) |
| Sync now | renderer `run.start` -> `import:start` -> `handleImportStart` -> `runner.start()` | Wrapped in `withDb` |
| First-run setup | `completeSourceSetup` calls `runner.start()` after saving the first source | Returns `{ ok: true, started }`; `started` can be `false` and the source is still saved. Wrapped in `withDb` |

Callers of `run.start` in the renderer: Overview header `SyncButton`, Sources and sync page `SyncButton` (only rendered when consent is granted), the Dashboard empty-state primary button (`canSync` is always `true` from Shell; `onSync = run.start`), and the Retention panel button (`disabled` while running).

### 5.2 Gating order

```mermaid
flowchart TD
    A[start] --> B{"isResetting()?"}
    B -->|yes| R1["started false, reason already_running"]
    B -->|no| C{"consent status granted? (a throw counts as no)"}
    C -->|no| R2["started false, reason no_consent"]
    C -->|yes| D{"active worker?"}
    D -->|yes| R3["started false, reason already_running"]
    D -->|no| E["sources = getSources(); a throw gives empty list"]
    E --> F{"0 sources?"}
    F -->|yes| R4["state set to idle; started false, reason no_sources"]
    F -->|no| G["snapshot settings sources (copy of id, path, lastSyncedAt)"]
    G --> H{"worker factory?"}
    H -->|none| X1["state error; started true"]
    H -->|yes| I["retentionDays = getRetentionDays(); a throw gives null"]
    I --> J["new SharedArrayBuffer(4) cancel flag; createWorker"]
    J -->|throws| X2["state error; started true"]
    J -->|ok| K["active = worker; log import.start; state running; started true"]
```

Refusal reasons (`ImportStartResult.reason`): `no_consent`, `already_running`, `no_sources`. There is **no `resetting` reason** in the contract. While a database delete is in progress:

- `import:start` and `sources:completeSetup` over IPC are wrapped in `withDb`, which throws `database_unavailable` before the runner is reached. The renderer maps the rejection to start problem `failed`.
- A direct `runner.start()` (the startup call, or any caller not behind `withDb`) returns `reason: 'already_running'` when `isResetting()` is true. This is the runner's own check, and it comes first, before the consent check.

`import:status` is not wrapped in `withDb`, so status polling keeps working during a reset.

### 5.3 Source snapshot at start

- `getSources()` (in `index.ts`) returns the resolved read root of each saved source (`resolveSourceRoot(path).root`), or the single `COGNIVO_HISTORY_DIR` folder when that override is set (unpackaged builds only: `!app.isPackaged`). These roots go to the worker as `workerData.sources`.
- The runner also copies the settings list (`id`, `path`, `lastSyncedAt`) as `settingsSnapshot`. It is used after the run to decide which sources to stamp and whether the changed flag may clear.
- Later add or remove affects only the next run (unit test "uses the snapshot taken at start; later changes affect only the next run").
- `retentionDays` is also read once at start. A retention change during a run does not reach that run (and a retention save stops the run first, see 8.2).

## 6. Worker pipeline

Worker data (`ImportWorkerData`): `dbPath`, `sources`, `retentionDays`, `cancelFlag` (SharedArrayBuffer), optional `logFilePath`, `logLevel`. The worker opens its own SQLite connection (`openStore(dbPath)`), logs through a logger that writes to the same log file, and has no electron imports.

```mermaid
sequenceDiagram
    participant R as Runner (main)
    participant W as Worker (own DB connection)
    R->>W: workerData
    W->>W: openStore, importHistory(db, opts)
    loop at most every 200 ms
        W-->>R: progress filesDone, filesTotal, bytesDone, bytesTotal
        R->>R: set running + progress, log import.progress (debug)
        R->>R: if consent not granted then cancel()
    end
    alt importHistory returned (done or cancelled)
        W->>W: log lines skipped, recomputeStale(touched sessions)
        W->>W: applyRetention if retentionDays set
        W-->>R: done with ImportSummary
    else importHistory threw
        W->>W: recomputeStale(empty touched list) repair pass
        W->>W: applyRetention if retentionDays set
        W-->>R: error with message
    end
    W->>W: db.close() in finally
    W-->>R: exit
    R->>R: active = null, whenIdle resolves
```

- Recompute and retention run after **every** outcome (done, cancelled, failed). Their own errors are logged (`analysis.error`, `retention.error`, each with a reason code) and do not change the run result. The `done` or `error` message is posted after them, so a data refetch after `done` sees derived data.
- Progress: `importHistory` calls `onProgress` after each file and after each flushed batch; the worker posts at most one message per 200 ms (`PROGRESS_INTERVAL_MS`, leading edge: the first call posts). Because of the throttle, the last file's progress may not be posted.
- Cancel is polled by the importer between files and after each flushed batch (default batch size 500 lines), not inside a batch, so a cancel is not instant.
- The worker `error` message is `err.message`, or `Import failed` for a non-`Error`. File content is never put in a message by the runner; the importer's own error messages are whatever the thrown error says.

## 7. Importer behaviour that Sync relies on

### 7.1 Discovery and per-file decision

1. For each source root, `readdirSync(root)`; on failure the root is skipped, `onSourceSkipped({ index, code })` fires and the worker logs `import.source_skipped` with the index and the lower-cased errno code (`unreadable` if none). Not a run error.
2. Discovery lists `<root>/<project>/*.jsonl` as session files, then `<root>/<project>/<sessionId>/subagents/agent-*.jsonl` as subagent files. A path already seen under an earlier source is dropped (`seenPaths`).
3. Each file is `stat`ed once up front to get total bytes. A failed stat is remembered as `null`.
4. Per file, in order:

```mermaid
flowchart TD
    A[next file] --> B{"cancel requested?"}
    B -->|yes| X["summary.cancelled = true; stop"]
    B -->|no| C{"stat failed?"}
    C -->|yes| F["filesFailed++; source_files row marked error"]
    C -->|no| D{"retention cutoff and mtime before cutoff?"}
    D -->|yes| E["filesExcluded++; no read, no source_files row"]
    D -->|no| G{"row exists, status not error, same size and mtime?"}
    G -->|yes| S["filesSkipped++"]
    G -->|no| H["start = 0 if new or shrunk, else bytes_read"]
    H --> I["importFile in batches, checkpoint per batch"]
    I -->|cancelled mid-file| X
    I -->|completed| J["filesImported++; if cutoff and session last activity before cutoff, delete session"]
```

An exception while importing a file counts `filesFailed`, calls `onFileFailed` (logger event `import.file_failed` with the file index, an error code if it is a safe code string, and a redacted message), writes `status = 'error'` on the file row, and the run continues with the next file. A file in `error` status is not skipped next run: it resumes from its checkpoint.

### 7.2 Idempotent re-import

- Each file has a `source_files` row (`size_bytes`, `mtime_ms`, `bytes_read`, `status`, `error_count`). Same size and mtime on a non-error row means skipped.
- There is no version gate. `status` is `partial` only for format drift (an `unknown_type:*` record or a `parser_exception:*` error); it stays `partial` while the file is resumed and is re-evaluated when the file restarts from 0. Bad JSON never causes it. Files with a Claude Code version other than 2.1.x are counted in `ImportSummary.filesUntestedVersion` (worker-side only, not in the IPC summary) and logged as `import.untested_version`. Tests: `importer.test.ts` "version and format drift", `parser.test.ts` "treats only unknown record types and parser crashes as format drift", `import-failure-log.test.ts` "import.untested_version".
- A grown file resumes from `bytes_read`, which stops at the last newline (a trailing partial line stays unread). A file smaller than its recorded size or checkpoint restarts from 0.
- Writes are upserts keyed on message, tool-use, turn and (session, model) ids. A session found under two sources is stored once.
- Each batch commits together with its checkpoint, so a cancel or crash loses at most the current batch. A cancelled file keeps its row as is, so the next run resumes from `bytes_read`.
- Tests: `importer.test.ts` "rerun is a no-op: files skipped, same rows and values"; `import-worker.test.ts` "cancel mid-way leaves a consistent DB and a second run completes" (integrity check ok, second run completes, third run changes nothing).

### 7.3 Vanished files and folders

- A source folder that is missing or unreadable is skipped (7.1 step 1); the run can still end `done`, even with 0 files.
- A file that disappeared from disk is simply not discovered. Its stored rows and `source_files` row are **kept** (tests "keeps rows and data of a file that vanished from disk", "keeps source_files rows and data for files that vanished"). The importer never deletes data for a missing file.
- A file that vanishes between discovery and the up-front `stat` counts as `filesFailed` (`cannot stat file`) and gets an error row.

### 7.4 Retention cutoff during import

- The worker passes `retentionDays` (snapshot at start); `cutoffFor(days, t0)` (`main/common/retention-cutoff.ts`) gives the cutoff, `null` for Forever.
- A file whose mtime is before the cutoff is not read, gets no `source_files` row, and counts as `filesExcluded`. Because it has no row, a later longer retention re-imports it if it is still on disk (unit test "skips an old-mtime file: no source_files row, counted as excluded").
- A file that is recent but whose session's last activity (`ended_at`, else `started_at`) is before the cutoff has its session deleted right after import (`deleteSessions`, in `store/repositories/session-delete.ts`; the importer does not import `retention`), and the session is removed from the "sessions" count.
- After the import the worker also calls `applyRetention(db, cutoff.iso)` and logs `retention.applied` with `sessions_deleted` and `file_rows_deleted`.
- Retention rules themselves are in [Retention_Implementation.md](Retention_Implementation.md).

### 7.5 Cost state and running sessions

- Claude Code writes a `cost_state` record for a session; the importer collects them per batch, sorts by ascending total cost, and applies each with `updateCost`, which sets `measured_cost_micro_usd` only when the session has none or the new value is `>=` the stored one (highest cost wins, ties to the later record). Null fields never overwrite stored values. When the update applies, the session's per-model costs are replaced from that same record.
- A session that is still running has no `cost_state` yet, so its `measured_cost_micro_usd` stays `NULL`. Its tokens and activity are stored; the dashboard labels such rows `activity_only` (per model and per session) and reports no spend with reason `no_measured_cost` when nothing has cost. No cost is estimated.
- When the session ends and a later sync reads the new `cost_state` line (the file grew, so the importer resumes from `bytes_read`), the spend appears.
- Test evidence: `importer.test.ts` "stores per-model costs from the cost-state record that wins the session total", "leaves ended_at NULL for a session with only a cost-state line". No test runs the full sequence (running, cost appended, resync) end to end; this is a stated gap in [Sync_Spec.md](Sync_Spec.md).

## 8. Progress, status text, cancel and shutdown

### 8.1 Progress and status text

| Where | Running with `filesTotal > 0` | Running, no progress yet | Not running |
|---|---|---|---|
| Overview header (Shell) | `Syncing {done} of {total} files` | falls through to `Last synced {relative}` or `Not synced yet` | `Last synced {relative}` if `lastSyncedAt`, else `Not synced yet` |
| Sources and sync header | `Syncing {done} of {total} files` | `Syncing…` | same as Overview |

- The text goes through `useThrottledText(text, 10_000)` (10 s) in both places, so a screen-reader live region is not updated more often than every 10 s. (Shell uses `STATUS_THROTTLE_MS = 10_000`.) The Sources page captures `now` once (`useState(() => Date.now())`), so its relative time only refreshes on re-mount; Shell refreshes `now` every 30 s.
- `SyncButton`: label `Syncing…` with a spinner and `aria-busy` while running, else `Sync now`. A click while `running` does nothing. The status `<p role="status">` is green only when `statusTone === 'ok'`, which both callers set only for `state === 'done'`.
- The sidebar footer shows `Last read {relative}.` or `Nothing read yet.` from the same `lastSyncedAt`.

### 8.2 Cancel

`runner.cancel()` writes `1` to the shared flag; it is a no-op when no worker is active. It is called from:

| Caller | When |
|---|---|
| `revokeConsent` | right after consent is flipped to `revoked` |
| Runner progress handler | after every progress message, if consent is no longer `granted` (covers `outdated` and revoke) |
| `shutdown()` | app quit, uncaught-error cleanup, database reset, retention save (see 8.3) |

- A cancelled run ends `state: 'cancelled'`, `summary.cancelled === true`; counts for work done so far are in `summary`. Per-source `lastSyncedAt` and the changed flag are not touched.
- If the flag is set but the importer has no file or batch boundary left, the run finishes as `done`.
- Consent loss other than revoke (policy `outdated`) cancels only through the progress handler, so it takes effect on the next progress message.
- Overview banner for `cancelled`: "Sync paused. Choose Sync now to resume where it stopped." (info tone). It is a status, not a control.
- The consent revoke sequence from the consent side is in [Consent_Implementation.md](Consent_Implementation.md).

### 8.3 Shutdown and terminate

```mermaid
flowchart TD
    A["shutdown(timeoutMs, default 3000)"] --> B{"active run?"}
    B -->|no| Z[return]
    B -->|yes| C["cancel(): set flag"]
    C --> D{"race: run finishes, or timer"}
    D -->|"run finished first"| Z
    D -->|timer first| E["await worker.terminate()"]
```

There is **no run timeout**; terminate happens only here. After `terminate()` the worker's `exit` event settles the run as `error` with `Import worker stopped unexpectedly (code N)` (if not already settled). `shutdown` does not wait for that exit.

| Caller | Timeout | After |
|---|---|---|
| App `before-quit` | 3000 ms | DB handles closed, `app.quit()` |
| Uncaught exception cleanup | 1000 ms (also raced against a 1 s timer) | handles closed, exit |
| `resetDatabase` | 5000 ms | if state still `running`: abort with `sync_still_running`; else close handles, delete files, relaunch |
| `saveRetentionChange` | default 3000 ms | if state still `running`: return `sync_running`; else apply the change |

## 9. Scenarios

### 9.1 Startup sync

```mermaid
flowchart TD
    A[app ready, DB opened normally] --> B["runner.start()"]
    B --> C{"consent granted?"}
    C -->|no| X1["refused no_consent, silent"]
    C -->|yes| D{"sources?"}
    D -->|none| X2["refused no_sources, state idle, silent"]
    D -->|1 or more| E["worker runs; window opens at once"]
    E --> F["renderer mounts: useImportRun polls import:status once; polls every 1 s while running"]
```

- A run already finished before the first poll never triggers `onDone` (see 9.4); data components load on mount anyway.
- Startup does not read `sourcesChangedSinceSync`.
- Recovery boot (database failed to open) has no runner and no sync.

### 9.2 Sync now

```mermaid
sequenceDiagram
    participant U as User
    participant H as useImportRun
    participant M as import:start (withDb)
    participant R as Runner
    U->>H: click Sync now
    H->>H: ignore if a start is in flight or prev state is running
    H->>M: import:start
    M->>R: start()
    alt started, or already_running
        R-->>H: result
        H->>H: prev = running, poll()
        loop every 1 s while running
            H->>M: import:status
        end
        H->>H: running to done, cancelled or error: onDone()
    else refused
        R-->>H: reason
        H->>H: set start problem, poll() once
    else IPC threw
        H->>H: start problem failed
    end
```

Start-problem texts (`PROBLEM_TEXT` in `useImportRun.ts`):

| Code | Text |
|---|---|
| `no_consent` | Allow access to your Claude Code history before syncing. |
| `already_running` | A sync is already running. It will finish on its own. |
| `no_sources` | No Claude folders are set up yet. Add one in Sources & sync, then sync again. |
| `failed` | The sync could not be started. Try again. (IPC rejected, including `database_unavailable`) |

- For `already_running` the hook shows the text and also treats the run as running (`prev = running`) and polls.
- A start problem is cleared only by the next `start()`; navigation does not clear it.

### 9.3 First-run setup

`sources:completeSetup` saves the first source (rules in [Sources_Implementation.md](Sources_Implementation.md)) and then calls `runner.start()` once. The run is the app's first sync. It runs even if the folder has no history and then ends `done` with 0 files. If `start()` refuses (for example `already_running`), `started` is `false` but the source stays saved.

### 9.4 Run finished: refresh

`useImportRun` calls `onDone` only when a poll sees `prev === 'running'` and the new state is `done`, `cancelled` or `error`. Shell increments `refreshKey`, which makes the Dashboard, stored-data summary and Sources table re-read. A run that finishes between two polls is still detected on the next poll. A run that finished before the first poll never fires `onDone`, since `prev` was never `running`.

### 9.5 Sources edited, consent lost, or file problems during a run

- Source add or remove during a run: the run keeps its snapshot; the new source is not stamped; the changed flag is not cleared at the end (list differs).
- Consent revoked: see 8.2; final state `cancelled`, nothing stamped.
- Source folder missing: skipped, run still `done`, and the source is still stamped (see 10).
- A file fails: counted in `filesFailed`, logged, run continues and can still end `done`.

## 10. Stamping, `lastSyncedAt` and the changed flag

Only on state `done` (not `cancelled`, not `error`), inside `finish()`, before the `done` state is published:

1. `lastSyncedAt = now` (ISO) is set in memory, then persisted with `setLastSyncedAt`. A persist failure logs `import.last_synced_persist_failed` (warn) and the in-memory value still stands.
2. `stampSources(runSources, settingsSnapshot, iso)`:
   - Reads the current settings list. A source is stamped when its **path equals a path in the start snapshot** and that path's resolved root is among the roots the worker ran. The whole list is rewritten with the new stamps; sources added during the run (not in the snapshot) keep their old value, and sources removed during the run are simply absent.
   - Flag: if the current list equals the snapshot (same length, same `id` and `path` at each index, so a reorder counts as changed), `setSourcesChangedSinceSync(false)`. Otherwise the flag is left as it was.
   - Any error is caught and logs `import.source_synced_persist_failed` (warn).
3. `set(next)` publishes `done`.

Consequences:

- Every snapshot source is stamped on `done`, **including sources whose folder was missing and skipped**. The runner has no per-source result.
- A cancelled or failed run may have committed files, yet shows an older `lastSyncedAt`.
- A source removed and re-added at the same path during a run would be stamped (matching is by path). Not tested.
- With `COGNIVO_HISTORY_DIR`, the worker reads only that folder, so no saved source's root matches and no source is stamped; the global time is set, and the flag clears if the list did not change.
- The global value feeds the header status and the sidebar footer; per-source values appear only in the Sources table.
- Tests: `runner.test.ts` "stamps each snapshot source on done and clears the flag when the list is unchanged", "leaves the flag set when the list changed during the run, and does not stamp on cancel".

Where the flag is raised is described in the producers' docs (source add/remove: [Sources_Implementation.md](Sources_Implementation.md); re-grant: [Consent_Implementation.md](Consent_Implementation.md); longer retention: [Retention_Implementation.md](Retention_Implementation.md)). The flag does not gate any sync.

## 11. Renderer side

### 11.1 `useImportRun(enabled, onDone)` (one instance, in `Shell`)

- On mount (when `enabled`) it polls `import:status` once. It schedules the next poll after 1000 ms **only** when the returned state is `running`. When idle there is no timer (test "schedules no timer while idle").
- A failed status call retries after 1 s only if the previous known state was `running`.
- `refresh()` is the same poll. Shell calls it when consent becomes granted; the Sources page calls it when it opens (granted); Retention calls it after saving; the Sources page calls it after add/remove.
- A sync started outside this hook (startup, `completeSetup`) is noticed only at the next poll or `refresh()`.
- `start()` is a no-op while a start call is in flight or the last known state is `running`.

### 11.2 Overview (`Shell.tsx`)

| Condition | Banner |
|---|---|
| `state === 'error'` | error tone: "The last sync did not finish ({error}). Choose Sync now to try again." (the parenthesis only when `error` is non-empty) |
| `state === 'cancelled'` | info tone: "Sync paused. Choose Sync now to resume where it stopped." |
| `startProblem` set | caution tone with the problem text; for `no_sources` it also has an "Open Sources & sync" button |

- These banners render regardless of consent state. The header `SyncButton` is also rendered when consent is not granted (the body shows the consent gate instead), so a press then yields `no_consent`.
- The Overview does not show the "Sources changed" prompt; only the Sources page does.
- Data & privacy and Diagnostics pages do not render the start problem; it can appear when navigating back to Overview or Sources.

### 11.3 Sources and sync page (status side)

- Header `SyncButton` only when consent is granted.
- Prompt "Sync now to read your history. Last synced <age>." with a `Sync now` button when `granted && state !== 'running' && sourcesChangedSinceSync === true`.
- Caution banner with `startProblem` while granted (text only, no button).
- Static "How syncing works" panel (startup sync, Sync now, one sync after first source, add/remove never start one, no background sync and no pause switch, running sessions have no cost yet).
- The table reloads when `refreshKey` changes (run finished). The table, add and remove are covered in [Sources_Implementation.md](Sources_Implementation.md).

## 12. Interactions with other features

| Feature | Interaction |
|---|---|
| Consent | Start gate is `status === 'granted'` (`outdated` blocked). Revoke cancels the run. Progress handler cancels when consent is lost. Grant and re-grant never start a sync. `sources:list` and `completeSetup` need `granted` |
| Sources | Runner receives resolved roots at start and stamps `lastSyncedAt` on `done`. Add, remove, validate never start a sync. A run uses its start snapshot |
| Retention | Worker applies retention after every run using `retentionDays` read at start. Importer excludes old files by mtime. A shorter-period save calls `runner.shutdown()` first and returns `sync_running` if the run did not stop. A longer-period save raises the changed flag; it does not start a sync |
| Database deletion | `resetDatabase` marks resetting, `runner.shutdown(5000)`, aborts with `sync_still_running` if still running, then closes handles, deletes DB files and relaunches. While resetting `import:start` throws `database_unavailable`. Settings (sources, flag, `lastSyncedAt`) are kept, so the UI can show "Last synced" for data that is gone until the next sync completes. After relaunch the startup sync re-imports when consent is granted and sources exist |
| Dashboard refresh | `onDone` bumps `refreshKey`; the Dashboard refetches. The worker recomputes derived metrics before posting `done`. The empty-state button calls `run.start` |
| Diagnostics and logs | Runner events (counts and codes only): `import.start`, `import.progress` (debug: `files_done`, `files_total`), `import.done` or `import.cancelled` (`files_seen`, `files_imported`, `files_failed`, `sessions`, `error_lines`, `skipped_total`, `durationMs`), `import.error` with `reason` (`no_worker`, `spawn_failed`, `worker_reported`, `worker_error`, `worker_exit` with `exit_code`), `import.last_synced_persist_failed`, `import.source_synced_persist_failed`. Worker events: `worker.start`, `worker.done`, `worker.error`, `import.source_skipped` (index and code), `import.file_failed` (index, code, redacted message), `import.lines_skipped` (counts per reason), `import.untested_version` (file count), `analysis.done`/`analysis.error`, `retention.applied`/`retention.error`. The unit test "logs only counts and codes (no content fields)" covers the runner side |
| App quit | `before-quit` waits up to 3 s for the worker, terminating on timeout, then closes the DB |

## 13. Edge cases and surprises

- No `resetting` reason exists (see 5.2): the IPC path throws `database_unavailable`, a direct `start()` says `already_running`.
- `no_sources` start resets a previous `error` or `cancelled` state to `idle`, so the Overview error or paused banner disappears.
- `{ started: true }` can accompany `state: 'error'` (no worker, spawn failure). The renderer then polls once and shows the error banner.
- After `done` is published, a start is still refused as `already_running` until the worker `exit` event arrives.
- The worker's `error` event followed by `exit` yields one `error` result (first wins), with the event's message.
- Status text on Overview can read "Last synced ..." while a run has no progress yet.
- The prompt is hidden while running but returns afterwards if the list changed during the run.
- A cancel during one very large batch or file waits until the next batch boundary.
- The status poll runs only while `running`; there is no idle polling.
- Dev override `COGNIVO_HISTORY_DIR` replaces all saved sources and is ignored in packaged builds.
- Progress totals count discovered files, including excluded and skipped ones.

## 14. Not implemented / non-behaviours

- No cancel or pause button and no `import:cancel` channel; the cancelled banner text says "paused" but no pause control exists.
- No run timeout or watchdog; terminate only in `shutdown()`.
- No background, scheduled or file-watching sync.
- No retry or backoff after an error; the user must press Sync now.
- No per-source sync, per-source error status, or per-source result; stamping is all-or-nothing on `done`.
- No `resetting` start reason and no `import:status` guard during reset.
- Run status and progress are not persisted across restarts; only `source_files` checkpoints and `lastSyncedAt` are.
- No estimate of cost for a running session.
- No deletion of stored data when a file vanishes or a source is removed.
- No file content, paths or message bodies in logs or in run status; `error` is a message string only.
- The runner does not read `sourcesChangedSinceSync` to decide whether to start.

## 15. Differences from the spec

- [Sync_Spec.md](Sync_Spec.md) says a running sync stops only when consent is revoked. In code it is also cancelled (or terminated) by app quit, an uncaught error, a database delete, and a retention save, and cancelled when consent becomes `outdated`.
- The spec says the "Sync paused" wording conflicts with "no pause option"; the code still shows that banner for `cancelled` (`Shell.tsx`).
- The spec's acceptance row for running-session cost is Partial, matching 7.5.

## 16. Source map

| Topic | File |
|---|---|
| Runner | `src/main/worker/runner.ts` |
| Worker and messages | `src/main/worker/import-worker.ts`, `src/main/worker/messages.ts` |
| Importer | `src/main/domains/importer/import.ts`, `src/main/domains/importer/skip-log.ts` |
| Retention helpers | `src/main/domains/retention/apply.ts` |
| IPC handlers and registration | `src/main/domains/importer/status.ts`, `src/main/ipc/index.ts`, `src/main/ipc/guard.ts` |
| Cancel on revoke | `src/main/domains/settings/consent.ts` |
| Retention save shutdown | `src/main/domains/retention/operations.ts` |
| Reset shutdown | `src/main/store/reset.ts` |
| Startup, dev override, quit | `src/main/app/index.ts` |
| Settings | `src/main/domains/settings/settings-store.ts` |
| Types and channels | `src/shared/contract/import.ts`, `src/preload/index.ts` |
| Hook | `src/renderer/src/data/useImportRun.ts` |
| Overview, banners | `src/renderer/src/app/Shell.tsx` |
| Sources page status | `src/renderer/src/features/settings/sources-sync/SourcesSync.tsx` |
| Button | `src/renderer/src/components/ui/SyncButton.tsx` |
| Tests | `tests/unit/runner.test.ts`, `tests/unit/import-worker.test.ts`, `tests/unit/importer.test.ts`, `tests/unit/database-delete.test.ts`, `src/renderer/src/data/useImportRun.test.tsx`, `src/renderer/src/components/ui/SyncButton.test.tsx`, `src/renderer/src/features/settings/sources-sync/SourcesSync.test.tsx`, `tests/e2e/launch.spec.ts`, `tests/e2e/dashboard.spec.ts`, `tests/e2e/sources.spec.ts`, `tests/e2e/consent-flow.spec.ts` |
| Intent | [Sync_Spec.md](Sync_Spec.md) |

## 17. IPC contract

| Channel | Input | Returns | Side effects |
|---|---|---|---|
| `import:status` | none | `ImportRunStatus` (runner status plus `sourcesChangedSinceSync`) | none; not blocked during reset |
| `import:start` | none | `ImportStartResult` `{ started, reason? }` with `reason` one of `no_consent`, `already_running`, `no_sources`; rejects with `database_unavailable` while resetting | may start a worker; may set state `error` while returning `started: true`; `no_sources` resets state to `idle` |
| `sources:completeSetup` | `{ path }` | `{ ok: true, started }` or an error code (see Sources doc) | saves the first source, then calls `runner.start()` |

Both `import:*` channels call `assertTrusted`. There is no cancel channel; the cancel flag is main-internal.

## 18. Rules for changing this feature

1. Only startup, `import:start` and `completeSetup` may call `runner.start()`. Never start a sync from source add/remove, consent grant, or retention save.
2. Any new start path goes through `runner.start()` so consent, one-run-at-a-time, the reset check and the source snapshot are enforced in main.
3. Do not let a database write run beside a retention delete or reset: those paths call `shutdown()` first and check the state. Keep that.
4. If you add a start refusal reason, update `ImportStartResult`, `PROBLEM_TEXT`, the Overview and Sources banners, and the tests together.
5. Keep stamping on `done` only, and keep the flag clearing conditional on the list being unchanged since start.
6. Keep the worker order: import, recompute, retention, then post. Keep recompute and retention on the error path too.
7. Keep logs and status to counts and codes. Never log paths, file names or content.
8. Changes to the worker, importer or schema must pass the idempotency and cancel tests (`importer.test.ts`, `import-worker.test.ts`, e2e restart and duplicate-source tests).
9. Update this document and the tests in the source map together.
