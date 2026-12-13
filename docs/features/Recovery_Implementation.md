# Recovery: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#10-source-map). Where the product spec ([Recovery_Spec.md](Recovery_Spec.md)) and the code differ, the code is described and the difference is noted. Behaviour not found in code is listed under [Not implemented / non-behaviours](#9-not-implemented--non-behaviours). Reset internals (`resetDatabase`, `deleteDatabaseFiles`, the Settings path) live in [Database_Deletion_Implementation.md](Database_Deletion_Implementation.md#5-recovery-state-reset); this document restates only what the recovery path needs.

## 1. Summary

- At startup, main tries to open and migrate `cognivo.db`. If that fails for any reason, the app boots into a **recovery state** instead of crashing. The window still opens, but the renderer shows the Recovery screen and nothing else.
- There are exactly three recovery codes: `cannot_open`, `migration_failed`, `newer_version`.
- In recovery state there is **no importer, no read connection, no database handle, and a reduced IPC set**.
- The only way out is **Reset database and relaunch** (all codes) or **Quit** (`newer_version` only).
- Reset deletes only `cognivo.db`, `cognivo.db-wal`, `cognivo.db-shm`. Settings (consent, sources, retention) and logs are kept. Claude's own history files are never touched.
- The renderer never sees raw error text or paths: only the code, and for `newer_version` two schema numbers. The real error goes to the log file.

## 2. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Main | `src/main/store/connection.ts` `openStore`, `StoreOpenError`, `openReadOnly` | Open the file, run the version check, set pragmas, migrate; open the read-only connection. |
| Main | `src/main/store/migrate.ts` `assertNotNewer`, `migrate`, `NewerSchemaError` | Detect a database from a newer app; apply migrations. |
| Main | `src/main/app/boot.ts` `openDatabaseOrRecover` | Never throws. Maps every failure to a `BootResult`; closes any handle it opened before returning recovery; logs the real error. |
| Main | `src/main/app/index.ts` | Calls `openDatabaseOrRecover`, branches on `boot.kind`. In recovery: `registerRecoveryIpc`, `createWindow`, `activate` handler, then returns (no runner, no `registerIpc`). |
| Main | `src/main/ipc/index.ts` `registerRecoveryIpc`, `registerCommonIpc` | Registers the reduced channel set. |
| Main | `src/main/app/recovery.ts` | Pure handlers `bootInfoFrom`, `handleRecoveryReset`, `handleRecoveryQuit`. |
| Main | `src/main/store/reset.ts` | `resetDatabase`, `deleteDatabaseFiles` (shared with Settings delete). |
| Preload | `src/preload/index.ts` | Exposes `boot.get`, `recovery.reset`, `recovery.quit`. |
| Renderer | `src/renderer/src/App.tsx` | Calls `boot.get()`; routes to `Recovery` or `Shell`. |
| Renderer | `features/recovery/Recovery.tsx` | The screen, copy per code, confirm dialog, error banner. |

## 3. Boot decision tree

`openDatabaseOrRecover(dbPath, log, migrations?)` returns `{ kind: 'ok', store, readStore }` or `{ kind: 'recovery', code, userVersion?, appSchemaVersion? }`. `dbPath` is `<userData>/cognivo.db` (`getDefaultDbPath`), never from the renderer.

```mermaid
flowchart TD
    A["openDatabaseOrRecover"] --> B["openStore: new Database(path)"]
    B -->|throws| CO["StoreOpenError -> cannot_open"]
    B --> C["assertNotNewer: read user_version<br/>(before any pragma)"]
    C -->|"user_version > app schema version"| NV["NewerSchemaError -> newer_version<br/>(+ userVersion, appSchemaVersion)"]
    C -->|"read fails (not a database)"| CO
    C --> D["pragmas: WAL, foreign_keys, synchronous, busy_timeout"]
    D -->|throws| CO
    D --> E["migrate(db)"]
    E -->|"throws (any other error)"| MF["migration_failed"]
    E --> F["openReadOnly(path)"]
    F -->|throws| CO2["close store -> cannot_open"]
    F --> OK["kind: ok"]
    CO --> R["kind: recovery"]
    NV --> R
    MF --> R
    CO2 --> R
```

Code mapping (`boot.ts`):

| Condition | Code | Extra fields | Log event (real error, in log file only) |
|---|---|---|---|
| `NewerSchemaError` from `openStore` | `newer_version` | `userVersion`, `appSchemaVersion` | `boot.newer_version` |
| `StoreOpenError` from `openStore` (open, version read, or pragma failure) | `cannot_open` | none | `boot.cannot_open` |
| Any other error from `openStore` (i.e. migration) | `migration_failed` | none | `boot.migration_failed` |
| `openReadOnly` throws after a successful `openStore` | `cannot_open` | none | `boot.cannot_open` (store is closed first) |

Details verified in code:

- `appSchemaVersion` is the highest `version` among the migrations; `newer_version` means `user_version > appSchemaVersion`.
- The newer-version check runs **before** `journal_mode = WAL`, because that pragma rewrites the file header. An older app therefore never modifies a newer database (e2e: file bytes identical after Quit).
- A file that is not a SQLite database fails when reading `user_version`; that is wrapped as `StoreOpenError`, so it is `cannot_open`, not `migration_failed`.
- A failing migration runs each migration in a transaction, so a bad migration leaves the file at its previous version. `openStore` closes the handle before rethrowing (unit test: after `migration_failed` the same path opens normally with the real migrations).
- No handle stays open on any recovery result.

### 3.1 After boot

In `main/app/index.ts`, `hardenSession()` and `createSettingsStore` run before the branch, so settings are readable in recovery state. On `kind === 'recovery'`: `registerRecoveryIpc({ settings, boot, dbPath })`, `createWindow()`, register the macOS `activate` handler, `return`. Nothing after that line runs: no `createImportRunner`, no `registerIpc`, no `runner.start()`.

## 4. Renderer routing (`App.tsx`)

```mermaid
flowchart TD
    S["App mounts"] --> P["ipc.bootGet()"]
    P -->|pending| L["Loading (role=status)"]
    P -->|"resolves state: ok"| SH["Shell"]
    P -->|"resolves state: recovery"| RV["Recovery code, userVersion, appSchemaVersion"]
    P -->|"rejects (any reason)"| FB["setBoot recovery / cannot_open"]
    FB --> RV
```

- `boot` starts `null`; the screen renders only `Loading` until `app:boot` settles.
- **`.catch` fallback:** if `app:boot` rejects, the renderer assumes `{ state: 'recovery', code: 'cannot_open' }`. This is a renderer-side guess; main may in fact be in normal state (see edge cases).
- `Shell` (and so `ConsentProvider`, navigation, Settings) is never mounted in recovery. The e2e test confirms no navigation, no links, and that setting `location.hash = '#/settings'` still shows the recovery screen.
- The route is decided once on mount; there is no re-fetch.

## 5. The Recovery screen

Layout (`Recovery.tsx`): brand line "Cognivo", a panel with `h1` (focused on mount, `tabIndex -1`), lead sentence, "Error code" label and the display code in `<code>`, a note, a two-item list, optional error banner, a visually hidden `role="status"` line, and the action buttons. Footer line: "The normal interface is not shown while the database cannot be used."

### 5.1 Copy per code

| Code | Title | Displayed code | Lead | Note |
|---|---|---|---|---|
| `cannot_open` | Cognivo cannot open its database | `DB_OPEN_FAILED` | The database file could not be opened, so the app cannot show your data. | This can happen after an interrupted shutdown or a damaged file. Resetting gives you a fresh database. |
| `migration_failed` | Cognivo could not update its database | `DB_MIGRATION_FAILED` | The database could not be upgraded to the format this version of Cognivo needs. | Resetting gives you a fresh database in the current format. Your data is rebuilt from Claude's files. |
| `newer_version` | This database is from a newer Cognivo | `DB_NEWER_VERSION` | It was written by a newer app version than the one you are running` (schema N, this app supports M)`. | Your data is safe if you quit. Reinstall the newer version of Cognivo to keep using it, or reset to start fresh with this version. |

- The schema suffix appears only when **both** `userVersion` and `appSchemaVersion` are defined (unit test: "schema 13, this app supports 12").
- The displayed code is a fixed label (`DB_*`), not the raw `RecoveryCode` and never error text.
- Common to all three: "**Reset database and relaunch** deletes only the database files. Your settings and logs are kept." and "Imported data is rebuilt from Claude's files after the reset, subject to your retention setting. Claude's own files are never touched."

### 5.2 Buttons

| Button | Shown for | Variant | Action |
|---|---|---|---|
| Quit | `newer_version` only (renderer) | default | `ipc.recoveryQuit()` immediately, no confirmation |
| Reset database and relaunch | all codes | destructive | opens the confirm dialog |

Both are `disabled` while `busy`. Quit is left of Reset in the actions row.

## 6. Actions

### 6.1 Reset

```mermaid
sequenceDiagram
    participant U as User
    participant R as Recovery.tsx
    participant M as "recovery:reset (ipc/index.ts)"
    participant H as handleRecoveryReset
    participant X as resetDatabase
    U->>R: click "Reset database and relaunch"
    R->>R: confirming = true (ConfirmDialog)
    U->>R: click "Reset and relaunch"
    R->>R: busy = true, error = null
    R->>M: ipc.recoveryReset()
    M->>M: assertTrusted
    M->>H: handleRecoveryReset(boot.code, reset)
    H->>X: resetDatabase(no runner, closeHandles no-op, deleteFiles, relaunch)
    X->>X: deleteDatabaseFiles(dbPath)
    alt delete succeeds
        X->>X: app.relaunch(); app.exit(0)
        Note over R: process exits; renderer stays busy
    else delete throws
        X-->>H: ok false, delete_failed (logged as reset.delete_failed with errno code only)
        H-->>R: ok false
        R->>R: error banner, busy = false, dialog closed
    end
```

Confirm dialog ("Reset the database?", confirm label "Reset and relaunch", destructive):

- **Deleted:** only the database files.
- **Kept:** consent, sources, retention setting, settings and logs. Claude's own history files are never touched.
- Cognivo relaunches. Imported data is rebuilt from Claude's files, subject to your retention setting.

Behaviour:

- Confirmation is a plain dialog: **no typed confirmation** (Settings delete requires typing `DELETE`; recovery does not).
- `handleRecoveryReset(code, reset)` returns `{ ok: false }` without calling `reset` when `code` is `undefined`, otherwise `{ ok: r.ok }`. The failure `code` from `resetDatabase` is collapsed away; the renderer only sees a boolean.
- In recovery `resetDatabase` is called with no `runner`, `closeHandles: () => {}`, and no `markResetting` / `clearResetting`. So the `sync_still_running` result cannot occur here and the `resetting` flag is not used.
- `deleteDatabaseFiles` removes `cognivo.db`, `-wal`, `-shm` with `rmSync(p, { force: true })` (non-recursive; missing files are fine). Nothing else is deleted.
- On success main calls `app.relaunch()` then `app.exit(0)`. `app.exit` does not fire `before-quit`.

### 6.2 Quit

- Renderer: only `newer_version` renders the button.
- Main: `handleRecoveryQuit(code, exit)` returns `{ ok: false }` for anything other than `newer_version` (and for `undefined`) without exiting; otherwise calls `app.exit(0)` and returns `{ ok: true }`.
- Quit does not touch the database file (e2e: bytes unchanged). Exit is immediate (`app.exit`), not the cleanup `before-quit` path.

### 6.3 Failure paths and messages

`run(action, failure)` in `Recovery.tsx`:

1. `busy = true`, clear error.
2. `await action()`. If `result.ok` is false it throws internally; if the call rejects, it is caught.
3. On any failure: set the error text and `busy = false`.
4. **Always** (success or failure) `confirming = false` afterwards. On success the process is about to exit, so the UI simply stays busy.

| Action | Failure text (the only text shown; never the underlying error) |
|---|---|
| Reset | The database could not be reset. Nothing was changed. Try again, or quit and reinstall. |
| Quit | Cognivo could not quit. Try again. |

Shown in an error `Banner` (`role="alert"`). Buttons are re-enabled. Triggers: `{ ok: false }` (delete failed, or main refused), or the invoke rejecting (for example an untrusted sender). The unit test confirms an `EACCES /Users/x/secret.db` rejection yields no path or errno text in the DOM.

A `{ ok: false }` reply from main is not retried automatically. The screen stays on the recovery view with the same code.

## 7. What is kept, deleted, and what exists in recovery mode

### 7.1 Kept vs deleted

| Item | Reset result |
|---|---|
| `cognivo.db`, `cognivo.db-wal`, `cognivo.db-shm` | Deleted |
| `settings.json` (consent, sources, retention days) | Kept (e2e asserts consent `granted`, retention `{ days: 30 }`) |
| `logs/` | Kept |
| Claude history folders | Never touched |

After relaunch, `openStore` creates a fresh file and migrates it. Imported data does not return by itself in the recovery step; it is rebuilt by the normal sync (see 7.3).

### 7.2 IPC available in recovery mode

`registerRecoveryIpc` = `registerCommonIpc(settings, bootInfoFrom(boot), null)` + two recovery channels. Every handler runs `assertTrusted` first.

| Channel | Registered in recovery? | Behaviour in recovery |
|---|---|---|
| `app:ping` | yes | normal ping |
| `consent:get` | yes | returns the stored consent state (read-only) |
| `log:write` | yes | renderer log forwarding |
| `app:boot` | yes | returns the `BootInfo` built from the boot result |
| `diagnostics:info` | yes | `readDb` is `null`, so `dbSchemaVersion` is `null`; log folder and app version returned |
| `diagnostics:reveal` | yes | opens the log folder |
| `recovery:reset` | yes | see 6.1 |
| `recovery:quit` | yes | see 6.2 |
| `consent:grant`, `consent:revoke` | **no** | handler absent; invoke rejects |
| `import:status`, `import:start` | **no** | absent |
| `dashboard:get` | **no** | absent |
| `sources:*` (default, validate, list, browse, add, remove, completeSetup) | **no** | absent |
| `data:summary`, `retention:*` | **no** | absent |
| `database:delete` | **no** | absent (reset goes through `recovery:reset`) |

Conversely, in normal state `recovery:reset` and `recovery:quit` are **not registered** (they are only registered by `registerRecoveryIpc`). `registerCommonIpc` in normal state serves `app:boot` as `{ state: 'ok' }`.

The preload still exposes the full `window.api` surface in both states; calling an unregistered channel rejects in the renderer. The recovery UI never calls them.

### 7.3 Consent, importer, and sync

- **Consent:** only readable (`consent:get`). It cannot be granted or revoked, and the consent modal does not exist in recovery (`Shell` / `ConsentProvider` are not mounted). Consent survives Reset unchanged.
- **Importer:** `createImportRunner` is not called and `runner.start()` is not reached, so no startup sync and no worker. `uncaughtException` / `before-quit` handlers guard with `runner?`, so they are safe.
- **Rebuild:** nothing in the recovery step re-imports. After the relaunch, normal boot runs: `runner.start()` "refuses unless consent is already granted", so a user who had consent `granted` gets a startup sync into the fresh database (subject to retention days and the saved sources). A user without consent does not.

## 8. Scenarios and edge cases

| Scenario | Result |
|---|---|
| Fresh install, no db file | `openStore` creates it; boot `ok`. |
| `cognivo.db` is a directory | `cannot_open`. Reset: `rmSync` is not recursive, so it throws; `delete_failed`; error banner; app stays on recovery; `reset.delete_failed` in log (e2e). Quit is refused by main (`ok: false`; e2e). |
| File is not a SQLite database | `cannot_open` (version read fails, wrapped as `StoreOpenError`). |
| `user_version` ahead of app | `newer_version` with both numbers. |
| Migration fails (e.g. conflicting existing `sessions` table in e2e) | `migration_failed`. Reset recovers. |
| `openReadOnly` fails after a good store open | store closed, `cannot_open`. |
| Reset succeeds | Relaunch; fresh db; normal UI (e2e asserts new inode and no `DB_*` text). |
| `app:boot` rejects in the renderer | Screen shows `DB_OPEN_FAILED` regardless of the true main state. If main is actually in normal state, `recovery:reset` is not registered, so pressing Reset rejects and the user sees the reset failure message. |
| Reset clicked twice / during work | Buttons disabled while `busy`; the dialog is built with `busy` so it is not dismissible mid-action. |
| `-wal` / `-shm` already missing | `force: true`, no error. |
| Second app instance | Existing `second-instance` handler focuses the open window; unrelated to recovery. |
| macOS dock re-open with no window | `activate` re-creates the window in recovery state too. |
| Closing the last window | `window-all-closed` calls `app.quit()` on every platform except macOS (`src/main/app/index.ts`). On macOS the app stays running. In recovery state `runner`, `store` and `readStore` are undefined, so the `before-quit` handler has nothing to shut down and goes straight to `app.quit()`. |

Differences from the spec: none contradictory. The spec says the screen "shows the error code". The code shows a display label (`DB_OPEN_FAILED` etc.), not the `RecoveryCode` string, plus schema numbers for `newer_version`. The spec's manual check (packaged build relaunch) is not covered by automated tests; e2e uses a dev build.

### 8.1 Interactions with other features

| Feature | Interaction |
|---|---|
| Consent ([Consent_Implementation.md](Consent_Implementation.md)) | State is preserved; read via `consent:get`; no grant/revoke or modal in recovery. |
| Sync / Sources ([Sources_Implementation.md](Sources_Implementation.md), [Sync_Implementation.md](Sync_Implementation.md)) | No importer, no `sources:*` in recovery. Sources are kept in `settings.json` and used after relaunch. |
| Database deletion ([Database_Deletion_Implementation.md](Database_Deletion_Implementation.md)) | Same `resetDatabase` / `deleteDatabaseFiles`; recovery has no runner, no typed confirm, boolean result. |
| Retention ([Retention_Implementation.md](Retention_Implementation.md)) | Setting kept; applied by the post-reset sync. No retention channels in recovery. |
| Diagnostics | `diagnostics:info` and `diagnostics:reveal` exist at the IPC level (with `dbSchemaVersion: null`), but the recovery screen has no UI that calls them. |
| Logging | Real errors are logged in main (`boot.*`, `reset.delete_failed`); `log:write` works from the renderer. |

## 9. Not implemented / non-behaviours

- No repair, backup, export, or "open read-only" option. No copy of the old database is kept before Reset.
- No Quit button for `cannot_open` / `migration_failed`, and main refuses it.
- No typed confirmation for Reset in recovery; no confirmation for Quit.
- No auto-retry of boot and no "try again" button; the route is decided once.
- No Settings, Diagnostics UI, consent modal, sources, retention or dashboard in recovery.
- No importer or sync during recovery.
- Reset result detail is not shown: `delete_failed` is not distinguished from "refused" in the UI.
- Quit does not run the clean `before-quit` shutdown; it uses `app.exit(0)`.
- The screen does not show the app version, schema versions (other than `newer_version`), the database path, or the log location.
- No in-place downgrade or newer-schema read compatibility.

## 10. Source map

| Concern | File |
|---|---|
| Boot decision, `BootResult` | `src/main/app/boot.ts` |
| Open, pragmas, `StoreOpenError`, read-only connection | `src/main/store/connection.ts` |
| `NewerSchemaError`, `assertNotNewer`, `migrate` | `src/main/store/migrate.ts` |
| Reset mechanics | `src/main/store/reset.ts` |
| Boot branch in main | `src/main/app/index.ts` |
| `registerRecoveryIpc`, `registerCommonIpc`, `assertTrusted` | `src/main/ipc/index.ts` |
| `bootInfoFrom`, `handleRecoveryReset`, `handleRecoveryQuit` | `src/main/app/recovery.ts` |
| Channels, `RecoveryCode`, `BootInfo`, `RecoveryActionResult` | `src/shared/contract/app.ts` |
| Preload bridge | `src/preload/index.ts` |
| Renderer wrappers | `src/renderer/src/data/ipc.ts` |
| Boot routing | `src/renderer/src/App.tsx` |
| Screen | `src/renderer/src/features/recovery/Recovery.tsx` |
| Unit tests (boot, handlers, reset) | `tests/unit/boot.test.ts` |
| Component and App routing tests | `src/renderer/src/features/recovery/Recovery.test.tsx` |
| E2E (three codes) | `tests/e2e/recovery.spec.ts` |

IPC contract:

| Channel | Direction | Request | Response | Registered in |
|---|---|---|---|---|
| `app:boot` | renderer to main | none | `BootInfo`: `{ state: 'ok' }` or `{ state: 'recovery', code, userVersion?, appSchemaVersion? }` | both states |
| `recovery:reset` | renderer to main | none | `RecoveryActionResult` `{ ok: boolean }` | recovery only |
| `recovery:quit` | renderer to main | none | `{ ok: boolean }`; `true` only for `newer_version` | recovery only |

`userVersion` / `appSchemaVersion` are included in `BootInfo` only when defined (set only for `newer_version`).

## 11. Rules for changing it

- Keep `openDatabaseOrRecover` non-throwing and handle-free on failure; add a unit test in `boot.test.ts` for any new failure branch.
- Keep the newer-version check before any pragma that writes. Do not reorder `openStore`.
- Adding a recovery code: extend `RecoveryCode`, `copyFor` (exhaustive switch), `openDatabaseOrRecover`, the Quit rule in `handleRecoveryQuit` if relevant, and add a unit, component, and e2e case.
- Never send error messages, paths, or stack text to the renderer; log them in main and send codes only.
- Any database-touching channel must stay out of `registerRecoveryIpc`; only add channels that need no database.
- Main re-checks every recovery action (`handleRecoveryReset`, `handleRecoveryQuit`); the renderer hiding a button is not the enforcement.
- Keep Reset limited to the three database files; changes to `deleteDatabaseFiles` must be reflected in the confirm dialog copy and [Database_Deletion_Implementation.md](Database_Deletion_Implementation.md).
- If the recovery reset needs a result code in the UI, change `RecoveryActionResult` and `handleRecoveryReset` together and update `Recovery.test.tsx`.
- Update this document and [Recovery_Spec.md](Recovery_Spec.md) acceptance evidence when behaviour changes.
