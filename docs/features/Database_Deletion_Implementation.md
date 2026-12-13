# Database deletion: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#10-source-map). Where the product spec ([Database_Deletion_Spec.md](Database_Deletion_Spec.md)) and the code could differ, the code is described and the difference noted. Behaviour not found in code is listed under [Not implemented / non-behaviours](#9-not-implemented--non-behaviours).

## 1. Summary

- Two entry points share one function, `resetDatabase()` (`src/main/store/reset.ts`):
  - **Settings > Data & privacy > Delete database** (`database:delete`), available in the normal boot state.
  - **Recovery screen > Reset database and relaunch** (`recovery:reset`), available only in the recovery boot state.
- The operation deletes **only** `cognivo.db`, `cognivo.db-wal` and `cognivo.db-shm`. It never touches `settings.json`, logs or Claude's own history files.
- On success the app relaunches (`app.relaunch()` then `app.exit(0)`). The relaunched app creates a fresh database and, if consent is `granted` and sources exist, runs the normal startup sync.
- The Settings path is available in **every consent state**. Main never reads consent in this flow.
- Main re-checks the typed confirmation (`DELETE`) for the Settings path. The recovery path has no typed confirmation (a plain confirm dialog only).

## 2. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Main | `src/main/store/reset.ts` | `deleteDatabaseFiles(dbPath)` (rm the three files, `force: true`, not recursive). `resetDatabase(deps)`: pure, fully injected orchestration (mark, shut down runner, close handles, delete, relaunch). |
| Main | `src/main/ipc/database.ts` | `handleDatabaseDelete(input, reset)`: validates `confirm === 'DELETE'`, else `confirmation_required`; otherwise returns `reset()`. |
| Main | `src/main/app/recovery.ts` | `handleRecoveryReset(recoveryCode, reset)`: refuses when not in recovery state; collapses the result to `{ ok }`. `handleRecoveryQuit` (related escape hatch). |
| Main | `src/main/ipc/guard.ts` | `withDb(isResetting, handler)`: throws `Error('database_unavailable')` while a reset is in progress. |
| Main | `src/main/app/index.ts` | Owns `resetting`, `store`, `readStore`, `runner`. Builds the real `reset` closure: `markResetting`, `clearResetting`, `closeHandles`, `deleteFiles`, `relaunch`, `log`. |
| Main | `src/main/ipc/index.ts` | Registers `database:delete` (normal state) and `recovery:reset` / `recovery:quit` (recovery state). Wraps database-touching channels in `withDb`. |
| Main | `src/main/worker/runner.ts` | `shutdown(timeoutMs)`, `cancel()`, `status()`, and an `isResetting` check at the top of `start()`. |
| Main | `src/main/app/boot.ts` | `openDatabaseOrRecover` decides ok vs recovery (closes any handle it opened before failing). |
| Preload | `src/preload/index.ts` | `api.database.delete(confirm)` sends `{ confirm }`; `api.recovery.reset()` / `quit()`. |
| Renderer | `DeleteDatabase.tsx` | Panel, typed-confirm dialog, phases `idle` / `deleting` / `relaunching`, error mapping. |
| Renderer | `Recovery.tsx`, `App.tsx` | Recovery screen and confirm dialog; `App` shows it when `boot.get()` says `recovery` (or when `boot.get()` rejects, treated as `cannot_open`). |
| Renderer | `ConfirmDialog.tsx` | Typed confirmation input, `busy` disables both buttons and makes the modal non-dismissible. |

## 3. The core operation: `resetDatabase`

Order is fixed and unit-tested (`tests/unit/database-delete.test.ts`):

1. `markResetting()` (optional dep). In Settings this sets `resetting = true` in `main/app/index.ts`.
2. If a `runner` was supplied: `await runner.shutdown(5000)`. Then if `runner.status().state === 'running'`: `clearResetting()` and return `{ ok:false, code:'sync_still_running' }`. Nothing was closed or deleted.
3. `closeHandles()`. In Settings: close `readStore`, set to `undefined`, close `store`, set to `undefined`. In recovery: a no-op (no handles are open in recovery state).
4. `deleteFiles()` inside try/catch. On a throw: log `reset.delete_failed` with an error **code only** (matches `^[A-Za-z0-9_]{1,32}$`, else `unknown`) and return `{ ok:false, code:'delete_failed' }`. No relaunch. The resetting mark is **not** cleared and the handles stay closed.
5. `relaunch()`: `app.relaunch(); app.exit(0)`. Return `{ ok:true }`.

`runner.shutdown(timeoutMs)`:

- No active worker: returns immediately.
- Otherwise sets the shared cancel flag, then waits for the run to finish or the timeout. On timeout it calls `worker.terminate()`.
- Because the worker's `exit` handler sets state `error` (or the worker already reported `cancelled`), `status().state === 'running'` after `shutdown` should be rare. `sync_still_running` is a defensive branch; the unit test reaches it by faking the status.

```mermaid
flowchart TD
    A["resetDatabase(deps)"] --> B["markResetting() if provided"]
    B --> C{"runner provided?"}
    C -- no --> F
    C -- yes --> D["await runner.shutdown(5000)"]
    D --> E{"status().state is running?"}
    E -- yes --> E1["clearResetting()"]
    E1 --> E2["return ok:false sync_still_running"]
    E -- no --> F["closeHandles()"]
    F --> G["deleteFiles() in try/catch"]
    G -- throws --> G1["log reset.delete_failed (code only)"]
    G1 --> G2["return ok:false delete_failed<br/>handles stay closed, mark stays on"]
    G -- ok --> H["relaunch(): app.relaunch + app.exit(0)"]
    H --> I["return ok:true"]
```

## 4. Settings > Delete database

### 4.1 UI states and wording

`DeleteDatabase` is rendered unconditionally inside `DataPrivacy` (after Stored data and Retention). It reads `useConsent().state` only to choose one sentence in the dialog. The button is disabled only while `phase !== 'idle'`.

| Phase | Meaning | Visible effects |
|---|---|---|
| `idle` | Nothing in flight. | Button enabled. Dialog confirm label "Delete and relaunch". |
| `deleting` | `database.delete('DELETE')` in flight. | Confirm label "Deleting…", dialog `busy` (both buttons and input disabled, not dismissible), status text "Deleting the database…", panel button disabled. |
| `relaunching` | Result was `ok:true`. | Status text "Relaunching Cognivo…". Phase is **never reset to idle** on success: the UI stays locked until the process exits. |

Panel text (static): Deletes all imported data (database and companion files); Keeps consent, sources, the retention setting and logs; Claude's own history files never touched; relaunches automatically; "Because consent stays granted, the startup sync re-imports what your retention setting allows"; Tip: for a full reset, revoke consent first.

Dialog "Delete the database?" shows Kept / relaunch bullets and one consent-dependent line:

| Consent status (renderer `state.status`) | Line shown |
|---|---|
| `granted` | "Consent stays granted, so the startup sync re-imports what your retention setting allows." |
| anything else (`not_granted`, `revoked`, `outdated`, or state not loaded yet) | "Consent is not granted, so nothing is re-imported until you grant it." |

Note: the static panel paragraph always says "Because consent stays granted…", even when consent is not granted. Only the dialog is state-aware.

### 4.2 Main flow

```mermaid
sequenceDiagram
    actor U as User
    participant R as DeleteDatabase.tsx
    participant P as preload
    participant M as ipc/index.ts (database:delete)
    participant H as handleDatabaseDelete
    participant D as resetDatabase
    participant RN as ImportRunner
    participant FS as filesystem
    U->>R: click "Delete database…"
    R->>R: clear error, open dialog
    U->>R: type DELETE, click "Delete and relaunch"
    R->>R: phase = deleting
    R->>P: ipc.database.delete("DELETE")
    P->>M: invoke database:delete {confirm}
    M->>M: assertTrusted(sender)
    M->>H: handleDatabaseDelete(input, reset)
    H->>H: confirm === "DELETE"?
    H->>D: reset()
    D->>D: resetting = true
    D->>RN: shutdown(5000)
    RN-->>D: resolved (worker stopped or terminated)
    D->>D: close readStore and store
    D->>FS: rm db, db-wal, db-shm
    D->>D: app.relaunch(); app.exit(0)
    Note over M,D: The process exits here
    D-->>M: ok true (may never reach the renderer)
    M->>M: log database.delete ok:true
    M-->>R: ok true
    R->>R: phase = relaunching
```

Important: `app.exit(0)` runs synchronously inside `relaunch`, so the `{ ok:true }` response may never be delivered. The `relaunching` phase is reached only if the IPC reply wins the race against process exit. In either case the user sees the window close and the app reopen.

### 4.3 Decision points

```mermaid
flowchart TD
    S["Click Delete database…"] --> Q{"phase is idle?"}
    Q -- no --> X["button disabled"]
    Q -- yes --> DLG["dialog opens, error cleared"]
    DLG --> T{"typed text equals DELETE exactly?"}
    T -- no --> TD["confirm disabled"]
    T -- yes --> CF["onConfirm: phase = deleting"]
    CF --> IP["ipc.database.delete('DELETE')"]
    IP --> TR{"sender trusted?"}
    TR -- no --> REJ["IPC rejects (Untrusted IPC sender)"]
    TR -- yes --> CH{"main: confirm === DELETE?"}
    CH -- no --> CR["ok:false confirmation_required"]
    CH -- yes --> RS["resetDatabase"]
    RS --> R1{"result"}
    R1 -- "ok:true" --> RL["phase = relaunching, process exits"]
    R1 -- "sync_still_running" --> E1["message: sync still stopping"]
    R1 -- "delete_failed" --> E2["message: quit and reopen"]
    REJ --> GE["catch: generic message"]
    CR --> E3["generic message"]
    E1 --> BACK["phase = idle"]
    E2 --> BACK
    E3 --> BACK
    GE --> BACK
```

### 4.4 Failure paths

| Code / cause | Where produced | Main state afterwards | Renderer message |
|---|---|---|---|
| `confirmation_required` | `handleDatabaseDelete` (confirm is not exactly the string `DELETE`, or input missing / not an object) | Unchanged, `resetting` never set | "Cognivo could not delete the database. Quit and reopen Cognivo, then try again." (generic). Not reachable from the UI because the dialog gates on the typed word; reachable by a direct IPC call. |
| `sync_still_running` | `resetDatabase` step 2 | `resetting` cleared, handles open, nothing deleted. The runner was told to cancel and may have been terminated. | "A sync is still stopping. Try again in a moment." |
| `delete_failed` | `deleteDatabaseFiles` threw (for example `EBUSY`, `EACCES`) | **Handles closed, `resetting` stays `true`, no relaunch.** Some of the three files may already be gone (files are removed in order db, -wal, -shm). Error code logged as `reset.delete_failed` (logger `store`). | "The database could not be deleted. Quit and reopen Cognivo before doing anything else." |
| IPC rejected (untrusted sender, or any thrown error) | `assertTrusted` or elsewhere | Whatever state main was in | Generic message (the `catch` in `onConfirm`). |

After any failure the renderer sets `phase = idle`, so the button and dialog are usable again. The `error` shows inside the dialog if it is open, and as a banner on the panel only when the dialog is closed (`error !== null && !open`). Opening the dialog again clears the error.

After `delete_failed`, the renderer does **not** lock itself. All of these then hold in main until restart:

- `resetting` is `true`, so every `withDb`-wrapped channel throws `database_unavailable` (section 6).
- `readStore` and `store` are `undefined` in `main/app/index.ts`, but `registerIpc` captured the closed `readDb` / `db` objects; only the `resetting` guard protects them.
- A second `database:delete` is not blocked. It would call `resetDatabase` again: `markResetting`, `runner.shutdown` (no active worker, returns at once), `closeHandles` (optional-chained, safe on `undefined`), then `deleteFiles` again. Nothing in code prevents or documents this retry; the UI text only advises restarting.

### 4.5 Running sync at delete time

- Consent state does not matter; only whether a worker is `active`.
- `shutdown(5000)` sets the shared cancel flag. The worker checkpoints and reports `done` with `cancelled`, or is terminated after 5 s. Either way its own DB connection ends with it.
- The runner's final state is `cancelled` (graceful) or `error` (terminated: exit handler reports "Import worker stopped unexpectedly"). Both are not `running`, so the reset proceeds.
- If the status is somehow still `running` after shutdown, the reset aborts with `sync_still_running` and `resetting` is cleared.
- The cancelled run's partial progress lives in the database being deleted, so nothing is resumed. The next run after relaunch starts from an empty database.
- `lastSyncedAt` is only set when a run finishes `done`, so a cancelled run does not stamp it.

### 4.6 Requests arriving during a reset

`resetting` is `true` from step 1 of `resetDatabase` until either `sync_still_running` clears it or the process exits (on `delete_failed` it is never cleared).

| Channel | Behaviour while `resetting` |
|---|---|
| `import:start` | `withDb` throws `database_unavailable` (rejected invoke). The runner's own `start()` also returns `{ started:false, reason:'already_running' }` when `isResetting()` is true; this is a second line of defence and not reachable via IPC. |
| `dashboard:get`, `data:summary`, `retention:preview`, `retention:save`, `sources:completeSetup`, `diagnostics:info` | `withDb` throws `database_unavailable`. |
| `import:status`, `retention:get`, `consent:get/grant/revoke`, `sources:default/validate/list/browse/add/remove`, `diagnostics:reveal`, `log:write`, `app:boot`, `ping` | **Not guarded.** They run normally (they use settings, not the database handles). |
| `database:delete` (again) | **Not guarded.** Runs `resetDatabase` again (see 4.4). |

`withDb` rejects by throwing synchronously inside the handler. `retention:save` wraps it in an `async` handler so it surfaces as a rejection; for the others the handler throws and Electron turns that into a rejected `invoke`. Renderer callers of those channels see a rejection, not a typed result. This window is short in the success case because the process exits right after deletion.

### 4.7 Quit and other lifecycle interactions

- **Relaunch uses `app.exit(0)`**, which does not emit `before-quit`. The normal quit cleanup (runner shutdown 3 s, closing handles, `app.quit` log line) is skipped. The reset itself already stopped the runner and closed the handles.
- **Normal quit during a reset**: `before-quit` runs `runner.shutdown(3000)` then `readStore?.close()` / `store?.close()`. Because `closeHandles` sets both to `undefined`, there is no double close. No code coordinates a user-initiated quit with an in-flight reset beyond that.
- **Uncaught exception** handler also closes and clears handles, then `app.exit(1)`; no reset-specific logic.
- **Single instance**: the relaunched process obtains the lock after the first one exits via `app.exit(0)`.
- The renderer window is not closed explicitly; process exit closes it.

## 5. Recovery-state reset

The recovery screen itself is documented in [Recovery_Implementation.md](Recovery_Implementation.md).

Recovery state exists when `openDatabaseOrRecover` fails at boot. Codes: `cannot_open`, `migration_failed`, `newer_version`. In that state `registerRecoveryIpc` registers a **reduced** IPC set: common channels plus `recovery:reset` and `recovery:quit`. There is no runner, no `readStore`, no `database:delete`, no `import:*`, no `sources:*`, no retention or data channels.

### 5.1 Differences from the Settings delete

| Aspect | Settings delete | Recovery reset |
|---|---|---|
| Channel | `database:delete` | `recovery:reset` |
| Available when | Normal boot state | Recovery boot state only (handler is not registered otherwise) |
| Main-side guard | `confirm === 'DELETE'` | `boot.code !== undefined` (always true when registered; `ok:false` otherwise) |
| Typed confirmation | Yes, UI and main | None. A plain confirm dialog only |
| Runner | Passed, shut down (5 s) | Absent; no shutdown |
| `markResetting` / `clearResetting` | Provided | Not provided (no `resetting` flag in this state) |
| `closeHandles` | Closes `readStore` and `store` | No-op (boot closed everything before returning recovery) |
| Result to renderer | `DatabaseDeleteResult` with codes | `{ ok: boolean }` only; codes are dropped |
| Log | `database.delete` (ipc logger) plus `reset.delete_failed` on failure | Only `reset.delete_failed` (store logger) on failure; no `database.delete` line |
| Relaunch | `app.relaunch(); app.exit(0)` | Same |

### 5.2 Flow

```mermaid
sequenceDiagram
    actor U as User
    participant RC as Recovery.tsx
    participant M as ipc/index.ts (recovery:reset)
    participant HR as handleRecoveryReset
    participant D as resetDatabase (no runner)
    participant FS as filesystem
    U->>RC: click "Reset database and relaunch"
    RC->>RC: confirming = true (dialog "Reset the database?")
    U->>RC: click "Reset and relaunch"
    RC->>RC: busy = true, error = null
    RC->>M: ipc.recoveryReset()
    M->>M: assertTrusted
    M->>HR: handleRecoveryReset(boot.code, reset)
    HR->>D: reset()
    D->>D: closeHandles (no-op)
    D->>FS: rm db, db-wal, db-shm
    alt delete ok
        D->>D: app.relaunch(); app.exit(0)
        D-->>HR: ok true
        HR-->>RC: ok true (UI stays busy)
    else delete throws
        D->>D: log reset.delete_failed (code)
        D-->>HR: ok false delete_failed
        HR-->>RC: ok false
        RC->>RC: error shown, busy = false
    end
```

### 5.3 Recovery UI behaviour

- Per-code copy (title, error display code, lead, note): `cannot_open` / `DB_OPEN_FAILED`, `migration_failed` / `DB_MIGRATION_FAILED`, `newer_version` / `DB_NEWER_VERSION` (adds schema numbers when both are known).
- **Quit** button appears only for `newer_version`. Main re-checks: `handleRecoveryQuit` returns `{ ok:false }` for any other code (e2e-verified for `cannot_open`). Quit calls `app.exit(0)` and does not touch the database file (e2e: bytes unchanged).
- The **Reset** button is shown for all three codes.
- Failure text: "The database could not be reset. Nothing was changed. Try again, or quit and reinstall." Shown on `ok:false` or any rejection. The message does not distinguish causes. "Nothing was changed" is the UI's claim; main only guarantees that no relaunch happened. With the three-file delete not atomic, a partial delete is possible in principle (code does not roll back).
- `run()` always calls `setConfirming(false)` at the end, so the confirm dialog closes after both success and failure. On success `busy` stays `true`, so both buttons stay disabled until the process exits.
- Recovery UI shows no Settings pages: `App.tsx` renders `Recovery` instead of the shell when `boot.state === 'recovery'`.
- If `boot.get()` itself rejects, `App` sets recovery with code `cannot_open`. In a normal-state main process the `recovery:reset` handler does not exist, so an invoke would reject and the UI would show the failure message.
- Common channels still work in recovery (`consent:get`, `log:write`, `app:boot`, `diagnostics:*`). `diagnostics:info` is passed `readDb = null`.

### 5.4 Real-world recovery cases (from e2e)

| Case | Reset outcome |
|---|---|
| `newer_version` (`PRAGMA user_version = 999`) | Reset deletes, relaunches into normal UI on a new inode. Settings kept. |
| `migration_failed` (conflicting `sessions` table) | Same. |
| `cannot_open` where `cognivo.db` is a **directory** | `rmSync` is not recursive, so it throws; `delete_failed`, no relaunch, error text shown, app stays on the recovery screen, `reset.delete_failed` in the log. |

## 6. What is kept vs deleted

| Item | Deleted? | Evidence |
|---|---|---|
| `cognivo.db`, `cognivo.db-wal`, `cognivo.db-shm` | **Yes** | `deleteDatabaseFiles`; unit test with real WAL activity |
| `settings.json` (consent, sources, retention, per-source and global `lastSyncedAt`) | No | Unit test: file byte-identical after reset; e2e compares consent, sources, retention after relaunch |
| Logs directory | No | Unit test and e2e (`logs` still exists) |
| Other files next to the db (for example `cognivo.db.bak`) | No | Unit test: sibling files untouched |
| Claude's own history files (the sources) | No | Never referenced by reset; unit test checks an old session file survives |
| Retention cutoff | Not reset | Setting survives, so expired sessions stay excluded from the rebuilt database (unit test: old-mtime file excluded on re-import) |
| Imported data (sessions, usage, cost, etc.) | Yes (it lives in the db) | |
| Renderer state | Not persisted in db; nothing to clean | |

Consequence of the above: `settings.lastSyncedAt` is left as it was. After a delete the global "last synced" value shown by Sync can predate the now-empty database until a new sync finishes. In a normal relaunch the startup sync stamps it again (the implementation plan notes `settings.json` is therefore not byte-identical after relaunch).

## 7. After relaunch

Startup (`main/app/index.ts`): open DB (creates a new file and applies migrations), register IPC, then `runner.start()`. `start()` refuses unless consent is `granted`.

| Consent before the delete | Startup sync after relaunch |
|---|---|
| `granted` | Runs if at least one source resolves (`getSources()` non-empty) and no sync is active: re-imports within the retention cutoff. A dev override `COGNIVO_HISTORY_DIR` (unpackaged only) replaces the source list. |
| `granted` but no sources | `start()` returns `no_sources`; runner set to idle. Nothing imported. |
| `not_granted`, `revoked`, `outdated` | `start()` returns `no_consent`. Database stays empty; dashboard, sources list and stored-data summary still answer `no_consent`. Granting consent does not start a sync (see `docs/features/Consent.md`). |

The e2e test verifies the `granted` case: new inode, `sess-recent` re-imported, `sess-old` excluded by the 30-day cutoff, consent/sources/retention unchanged, `Overview` visible.

The recovery reset relaunches into the same startup path.

## 8. Interactions with other features

| Feature | Interaction |
|---|---|
| **Consent** | Not read by main in the delete flow, so delete works in all four states (unit-tested with all four). Consent is preserved. Revoking first (the UI tip) only prevents the post-relaunch re-import. Dialog wording depends on renderer consent state. |
| **Sources** | Preserved. `sources:*` channels that do not need the db are not guarded during a reset. `sources:completeSetup` (starts a sync) is guarded. |
| **Retention** | Setting preserved and applied on the next import. `retention:preview` / `retention:save` are guarded. Retention delete (partial) and Delete database are separate mechanisms. |
| **Sync (ImportRunner)** | Stopped by `shutdown(5000)` first. `start()` refuses while resetting. Startup sync after relaunch depends on consent and sources. |
| **Stored-data summary** | `data:summary` is guarded during a reset. After relaunch it reads the new, initially empty database, so the figures drop until the sync repopulates them. |
| **Diagnostics** | `diagnostics:info` is guarded (it queries `readDb`); `diagnostics:reveal` is not. |
| **Recovery** | Same `resetDatabase`; different channel, no runner, no typed confirmation, boolean result (section 5). |
| **Logging** | `database.delete` (ipc logger) records ok or code; `reset.delete_failed` (store logger) records an error code only, never a message or path. |

## 9. Not implemented / non-behaviours

- Delete database does **not** touch `settings.json`, consent, sources, retention, logs or Claude's files, and there is no option to.
- No backup, export, undo or "move to trash" of the database.
- No automatic revoke of consent and no "revoke first" option in the dialog. The tip is text only.
- No clearing of `lastSyncedAt` (global or per source) on delete.
- No `resetting` start reason in `ImportStartResult` (`no_consent | already_running | no_sources`). A reset surfaces as `database_unavailable` (rejected IPC) or `already_running` from the runner.
- No retry loop, rollback or restore on `delete_failed`; no automatic restart and no renderer lock (spec intent: the user restarts manually, UI only advises it).
- No confirmation-mismatch UI path: `confirmation_required` is mapped to the generic text and cannot occur from the UI.
- No delete through the recovery screen of anything but the three database files; no typed confirmation there.
- No consent check, no cooldown, no rate limit, and no guard against concurrent `database:delete` calls.
- No handling of Windows file-lock specifics beyond the generic `delete_failed` path. The e2e spec skips on win32 (`ps`-based cleanup).
- The e2e delete spec skips (not fails) if the relaunched process cannot be observed.
- Quit does not wait for or cancel a reset; relaunch bypasses `before-quit`.
- Spec difference: [Database_Deletion_Spec.md](Database_Deletion_Spec.md) says the app "relaunches"; the code relaunches but the reply to the renderer may not arrive before the process exits (UI "Relaunching…" phase is best-effort).

## 10. Source map

| Concern | File |
|---|---|
| Delete files, `resetDatabase`, `ResetResult`, `ResetDeps` | `src/main/store/reset.ts` |
| `database:delete` handler (typed confirm) | `src/main/ipc/database.ts` |
| Recovery handlers (`bootInfoFrom`, reset, quit) | `src/main/app/recovery.ts` |
| `withDb` guard | `src/main/ipc/guard.ts` |
| Channel registration, `registerRecoveryIpc`, `registerIpc`, guarded channels, `database.delete` log | `src/main/ipc/index.ts` |
| `resetting`, handle ownership, real reset closure, relaunch, `before-quit`, startup `runner.start()` | `src/main/app/index.ts` |
| Runner `shutdown`, `cancel`, `start` gates (`isResetting`, consent, sources) | `src/main/worker/runner.ts` |
| Boot decision and recovery codes | `src/main/app/boot.ts` |
| Contract types: `DatabaseDeleteResult`, `RecoveryActionResult`, `RecoveryCode`, channels `database:delete`, `recovery:reset`, `recovery:quit` | `src/shared/contract/app.ts` |
| Bridges | `src/preload/index.ts`, `src/renderer/src/data/ipc.ts` |
| Settings UI | `src/renderer/src/features/settings/data-privacy/DeleteDatabase.tsx`, `DataPrivacy.tsx` |
| Recovery UI and routing | `src/renderer/src/features/recovery/Recovery.tsx`, `src/renderer/src/App.tsx` |
| Dialog | `src/renderer/src/components/ui/ConfirmDialog.tsx` |
| Unit tests | `tests/unit/database-delete.test.ts`, `tests/unit/store-reset.test.ts`, `tests/unit/boot.test.ts`, `tests/unit/import-runner.test.ts` |
| Renderer tests | `DeleteDatabase.test.tsx`, `DataPrivacy.test.tsx`, `Recovery.test.tsx` |
| E2E | `tests/e2e/delete-database.spec.ts`, `tests/e2e/recovery.spec.ts`, `tests/e2e/a11y-keyboard.spec.ts` (keyboard reach and cancel) |
| Product intent (not authoritative) | [Database_Deletion_Spec.md](Database_Deletion_Spec.md), [Recovery_Spec.md](Recovery_Spec.md) |

### IPC contract

| Channel | Renderer API | Request | Response | Registered in | Guarded by `withDb` |
|---|---|---|---|---|---|
| `database:delete` | `api.database.delete(confirm)` | `{ confirm: string }` | `{ ok:true }` or `{ ok:false, code: 'confirmation_required' \| 'sync_still_running' \| 'delete_failed' }` | Normal state | No |
| `recovery:reset` | `api.recovery.reset()` | none | `{ ok: boolean }` | Recovery state only | n/a |
| `recovery:quit` | `api.recovery.quit()` | none | `{ ok: boolean }` (true only for `newer_version`) | Recovery state only | n/a |
| `app:boot` | `api.boot.get()` | none | `{ state:'ok' }` or `{ state:'recovery', code, userVersion?, appSchemaVersion? }` | Both | n/a |

All handlers call `assertTrusted(event, channel)` first; an untrusted sender gets a thrown `Untrusted IPC sender` and a logged `ipc.refused`.

## 11. Rules for changing the feature

1. Keep the order in `resetDatabase`: mark, stop the runner, close handles, delete, relaunch. Never delete before every handle (including the worker) is closed.
2. Keep `deleteDatabaseFiles` limited to the three database files, non-recursive. Never delete `settings.json`, the logs directory or Claude's folders; extend `tests/unit/store-reset.test.ts` and the real-files test in `database-delete.test.ts` if anything changes.
3. Any new channel that uses `store`, `readStore` or the worker must be wrapped in `withDb(isResetting, ...)`. Channels that do not touch the database may stay unguarded, but state that choice.
4. Keep main as the authority: the typed `DELETE` check stays in `handleDatabaseDelete`, independent of the dialog.
5. Never log paths or error messages from the reset; code only (`reset.delete_failed`).
6. Adding a result code means updating `DatabaseDeleteResult` (`contract/app.ts`), the renderer `MESSAGES` map, the tests, and this doc. Note `MESSAGES[result.code] ?? GENERIC` falls back to the generic message for unknown codes.
7. If you make `delete_failed` lock the UI or clear the mark, revisit the spec decision ("restart is required") and the comments in `reset.ts`.
8. Do not make delete depend on consent unless the spec changes; the unit test runs it in all four states.
9. Keep recovery reset and Settings delete on the same `resetDatabase`; if recovery ever gains a runner or handles, pass them in.
10. After changing code run `graphify update .` and the unit, renderer and e2e tests listed in the source map.
