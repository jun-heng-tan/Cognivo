# Diagnostics and logging: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#10-source-map). Where the product spec ([Diagnostics_Spec.md](Diagnostics_Spec.md)) and the code differ, the code is described and the difference is noted in [section 9](#9-differences-from-the-spec). Behaviour not found in code is listed under [Not implemented / non-behaviours](#8-not-implemented--non-behaviours).

## 1. Summary

- Diagnostics (Settings > Diagnostics) is a read-only page with four values and one button: **log folder**, **Reveal in Finder**, **app version**, **database schema version**.
- Everything on the page is resolved in the **main process**. The renderer sends no input to either Diagnostics channel.
- The page is a thin view over the logging system. Logging is a **codes-only** design: only numbers, booleans, `null` and short code strings can reach a log line. Free text is dropped at runtime.
- The one deliberate exception to "codes only" is a **strictly redacted error message** for import file failures (`import.file_failed`), plus a lightly redacted message for errors that carry a system code (`ENOENT`, `SQLITE_*`).
- Diagnostics is available in every consent state. In recovery mode the IPC handlers are registered, but the page is not reachable from the recovery screen (see 5.2).
- The page does not claim logs are safe to share, and offers no copy, export or upload.

## 2. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Shared | `src/shared/log-types.ts` | `LogLevel`, `LogArea`, `CODE_PATTERN`, `isCode`, `SafeString`, `code()`, `LogFields`. No imports, usable in main, worker and renderer. |
| Main | `src/main/logging/logger.ts` | Pure logger (no Electron import): `createLogger`, level filter, field validation, rotation, `redactMessage`, `redactFileErrorMessage`, `getLogDir`, `resolveLogLevel`. |
| Main | `src/main/logging/main-logger.ts` | Electron-aware setup: `getLogSettings`, `getRootLogger`, `getLogger(area)`, `codeOr`. |
| Main | `src/main/ipc/diagnostics.ts` | Pure handlers `handleDiagnosticsInfo`, `handleDiagnosticsReveal`. |
| Main | `src/main/ipc/log.ts` | `handleLogWrite`: validates untrusted renderer log requests. |
| Main | `src/main/ipc/index.ts` | Registers `diagnostics:info`, `diagnostics:reveal`, `log:write` in `registerCommonIpc` (each `assertTrusted`). |
| Main | `src/main/domains/importer/skip-log.ts` | `logLinesSkipped`: per-sync skipped-line counts. |
| Worker | `src/main/worker/import-worker.ts` | Creates its own logger on the same file; logs `worker.*`, `import.source_skipped`, `import.file_failed`, `import.lines_skipped`, `import.untested_version`, `analysis.*`, `retention.*`. |
| Main | `src/main/worker/runner.ts` | Logs `import.start`, `import.progress` (debug), `import.done` / `import.cancelled`, `import.error`. |
| Preload | `src/preload/index.ts` | Exposes `diagnostics.info()`, `diagnostics.reveal()`, `log.write(request)`. |
| Renderer | `Diagnostics.tsx` | The page. |
| Renderer | `src/renderer/src/main.tsx` | Sends `renderer.error` and `renderer.unhandled_rejection` through `log.write`. |

## 3. The Diagnostics page

```mermaid
sequenceDiagram
    participant U as User
    participant D as Diagnostics.tsx
    participant M as Main (diagnostics:info)
    participant DB as readDb (PRAGMA user_version)
    U->>D: Open Settings > Diagnostics
    D->>M: diagnostics.info()
    M->>M: assertTrusted, withDb(isResetting)
    M->>DB: pragma user_version (if readDb)
    M-->>D: logFolder, appVersion, dbSchemaVersion
    D->>U: render values
    U->>D: Reveal in Finder
    D->>M: diagnostics.reveal()
    M->>M: shell.openPath(logFolder)
    M-->>D: resolves (always, even if openPath reports an error string)
```

### 3.1 What each value is and how it is resolved

| Shown | Source | Resolution |
|---|---|---|
| Log folder | `DiagnosticsInfo.logFolder` | `getLogDir(app.getPath('userData'))`, i.e. `<userData>/logs`. Computed once when common IPC is registered. This is shown **whether or not the folder exists**. |
| App version | `DiagnosticsInfo.appVersion` | `app.getVersion()`. |
| Database schema version | `DiagnosticsInfo.dbSchemaVersion` | `readDb.pragma('user_version', { simple: true })` if it is a number, else `null`. `readDb` is `null` in recovery. The UI shows the number, or `Unavailable` for `null`. |

Page states:

| State | Log folder / Reveal | Versions |
|---|---|---|
| Before the first response | text `Loading`; Reveal button disabled (`!info`) | `Loading` |
| Loaded | path shown in `<code>`; Reveal enabled | values shown |
| `diagnostics.info()` rejects | stays `Loading`, Reveal stays disabled; banner "Diagnostics could not be loaded." | stays `Loading` |
| Reveal rejects | banner "The log folder could not be opened." (cleared when Reveal is clicked again) | unchanged |

The page loads once on mount (empty `useEffect` deps). There is no refresh button and no polling.

The page copy is: "Logs and version information for troubleshooting. Always available, whatever the consent state." It contains no safe-to-share claim.

## 4. Reveal behaviour

- `diagnostics:reveal` takes **no argument**. `handleDiagnosticsReveal(logFolder, openPath)` has arity 2 (unit test asserts `.length === 2`), and the IPC wrapper passes only the main-resolved `logFolder` and `(p) => shell.openPath(p)`.
- A compromised renderer therefore cannot choose what is opened.
- `shell.openPath` resolves to an error **string** (empty on success). The handler awaits it and **discards it**: it is never forwarded to the renderer. Consequence: if the folder does not exist or cannot be opened and `openPath` resolves with an error string, Reveal still resolves and the page shows **no error**. The "could not be opened" banner appears only if the IPC call itself rejects (untrusted sender, or `openPath` throwing).
- Reveal does not create the folder. It is not wrapped in `withDb`, so it works during a database reset (info does not, see 6).
- Nothing is logged by the Reveal or Info handlers other than `ipc.refused` on an untrusted sender.

## 5. Availability

### 5.1 Consent states

Diagnostics has no consent check in the handlers, the page or `Shell`. The nav entry `diagnostics` is under Settings. In every state (`not_granted`, `granted`, `revoked`, `outdated`) the page loads and works. When not granted, the usual `ConsentNotice` banner is shown on Settings pages (see [Consent_Implementation.md](Consent_Implementation.md)); the Diagnostics values are not consent-gated. The Settings test asserts the page for `granted`; the e2e consent flow navigates to it.

### 5.2 Recovery mode

```mermaid
flowchart TD
    A[App boot] --> B{"openDatabaseOrRecover"}
    B -->|ok| C["registerIpc -> registerCommonIpc(readDb = readStore)"]
    B -->|"recovery"| D["registerRecoveryIpc -> registerCommonIpc(readDb = null)"]
    D --> E["diagnostics:info returns dbSchemaVersion = null"]
    D --> F["diagnostics:reveal works"]
    D --> G["App.tsx renders Recovery, not Shell"]
    G --> H["No Diagnostics nav, no link to it"]
```

- `registerCommonIpc` registers `ping`, `consent:get`, `log:write`, `app:boot`, `diagnostics:info`, `diagnostics:reveal` in both boot paths. In recovery it is called with `readDb = null`, so `dbSchemaVersion` is `null`.
- Recovery then adds only `recovery:reset` and `recovery:quit`.
- **The renderer does not offer Diagnostics in recovery.** `App.tsx` renders `<Recovery />` instead of `<Shell />` when `boot.state === 'recovery'`, and `Recovery.tsx` has no Diagnostics page or link. So the `Unavailable` state is reachable through the IPC only (and in the unit test), not from the real recovery screen. The recovery copy only says logs are kept.
- Boot failures are logged: `boot.newer_version`, `boot.migration_failed`, `boot.cannot_open` (area `store`, with the error through the error redactor).

## 6. Edge cases

| Situation | Behaviour |
|---|---|
| Dev run, file logging off | `<userData>/logs` is still displayed. The folder may not exist. Reveal then resolves silently without opening anything useful. File logging is on only when packaged or `COGNIVO_LOG_TO_FILE=1`. |
| Database reset in progress | `diagnostics:info` is wrapped in `withDb(isResetting)`, which throws `database_unavailable`; the page shows "Diagnostics could not be loaded." if it loads at that moment. Reveal is unaffected. |
| `PRAGMA user_version` not a number | `dbSchemaVersion` is `null` and the UI shows `Unavailable`. |
| `pragma` throws | Not caught in `handleDiagnosticsInfo`; the IPC call rejects and the page shows the load banner. |
| Log folder unwritable or deleted while running | The logger never throws. A failed append sets `fileBroken`, writes one `log.file_unwritable` warn to the console, and stops writing to the file for the rest of that logger's life. If only the directory is missing (ENOENT), it is recreated and the write retried. |
| Log folder unreadable by the user | Not detected by the page; Reveal behaves as in section 4. |
| Packaged app console | `console` sink is on only when `!app.isPackaged`. A packaged app with an unwritable log file has the one warning dropped (no console output visible). |
| Page opened twice | Re-fetched on each mount. |

## 7. Logging behaviour

### 7.1 Location, format, level, rotation

| Item | Behaviour |
|---|---|
| Folder | `<userData>/logs` (`getLogDir`). |
| File | `app.log`, rotated to `app.1.log` ... `app.4.log`. |
| Written when | `app.isPackaged` or env `COGNIVO_LOG_TO_FILE=1`. Otherwise no file (dev default is console only). |
| Console | Also printed when `!app.isPackaged`. The worker logger never prints to console. |
| Format | One JSON object per line: `t` (ISO time), `level`, `area`, `event`, then fields. |
| Levels | `error`, `warn`, `info`, `debug`. Threshold from `COGNIVO_LOG_LEVEL` if it is one of the four, else `info` when packaged and `debug` otherwise. A line is written if its level is at or above the threshold in severity. |
| Areas | `main`, `import`, `ipc`, `store`, `renderer`, `worker`, `settings`. |
| Rotation | Before an append, if the file has size > 0 and `size + line > maxBytes` (default 1,000,000), rotate: delete `app.<maxFiles-1>.log`, shift `n -> n+1`, rename `app.log -> app.1.log`. Default `maxFiles` is 5 (minimum 1; with 1 the file is deleted instead). Every step tolerates ENOENT and races. |
| Concurrency | One `appendFileSync` per whole line (O_APPEND), so the main thread and the import worker can write the same file without interleaving partial lines. Handles are never held open. |
| Worker | `import-worker.ts` makes its own logger with the main's file path and level (`logLevel ?? 'info'`). If main has no file path (dev default), the worker logs nowhere. |

### 7.2 Redaction and what can never be logged

```mermaid
flowchart TD
    A["log call: area, event, fields, err"] --> B{"event matches CODE_PATTERN?"}
    B -->|no| B1["event = invalid_event<br/>+ extra warn log.invalid_event"]
    B -->|yes| C
    B1 --> C["for each field"]
    C --> D{"key is a code AND<br/>value is number(finite) / boolean / null / code string?"}
    D -->|yes| E[keep]
    D -->|no| F["drop; count"]
    F --> G["extra warn log.field_dropped { count }"]
    A --> H{"err given?"}
    H -->|"not an Error"| H1["err_name = NonError"]
    H -->|"Error"| I["err_name = name if code else Error"]
    I --> J{"err.code is a code string?"}
    J -->|yes| K["err_code + err_message = redactMessage(message), max 200"]
    J -->|no| L["message NOT logged"]
    I --> M["err_frames = top 3 function names, joined by >, no file paths"]
```

Code typing:

- `CODE_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/`. `isCode()` tests it. `SafeString` is a branded string type; only `code(s)` produces one (throws on a non-code). `LogFields` is `Record<string, number | boolean | null | SafeString>`, so TypeScript rejects free text at compile time.
- The same rule is **enforced at runtime** in `emit`: a field is kept only if its key matches `CODE_PATTERN`, is not already a record key (`t`, `level`, `area`, `event`), and its value is `null`, a boolean, a finite number or a code string. Everything else is dropped and counted.
- Event names must be codes; otherwise `invalid_event` is logged and a `log.invalid_event` warning follows.

Error messages:

- `errorFields` logs a message **only** for `Error`s with a string `.code` that is itself a code (system errors such as `ENOENT`, `SQLITE_*`). Messages of generic errors (for example `JSON.parse`) are never logged, because they can embed input text.
- When logged, the message goes through `redactMessage`: quoted strings longer than 20 characters become `<str>`, Windows drive paths, UNC paths and absolute POSIX paths become `<path>` (paths with spaces are consumed to a quote or end of line), then truncated to 200 characters.
- Stack traces: only function names of the top three frames, no file paths.

Import file failures (`logger.fileFailed`, event `import.file_failed`, area `import`, level `warn`):

- Fields: `file_index` (0-based) and `err_code` if the error has a code. Plus `err_message` from the stricter `redactFileErrorMessage`: all quoted text (balanced, or the rest after an unbalanced quote) becomes `<q>`; text after `Unexpected token/identifier/...` becomes `<tok>`; any path, drive letter or token containing a slash is removed; `position/line/column/offset/char N` becomes `<n>`; digit runs of 3+ become `<n>`; any remaining slash or backslash is deleted; truncated to 200 characters. Over-redaction is intended.
- The file path and line numbers are not logged. The database `source_files.last_error` keeps the real path (unit test asserts this).

What can never be logged (by construction, tested):

- Message or prompt content, file paths, directory names, usernames, home directory, free-text strings, or file names. The e2e logging test imports a fixture with `SECRET_*` text, a corrupt file and paths, then asserts none of those strings, `env.base`, `env.userData` or `homedir()` appear in any log line.

Version at start: `app.start` logs `version` only if the version string is itself a code, else `unknown`.

### 7.3 Which events log what

| Area | Event | Level | Fields |
|---|---|---|---|
| main | `app.start` | info | `version` |
| main | `app.quit` | info | none |
| main | `process.uncaught_exception`, `process.unhandled_rejection` | error | error fields (above). After an uncaught exception the app shuts down the runner (about 1 s), closes DBs and exits 1. |
| main | `child_process_gone` | error | `type`, `reason` (via `codeOr`) |
| main | `render_process_gone` | error | `reason` |
| store | `store.open` | info | `migrations_applied`, `user_version` |
| store | `boot.newer_version`, `boot.migration_failed`, `boot.cannot_open` | error | error fields |
| store | recovery reset failure event | error | `code` |
| settings | `settings.read_failed` | warn | `reason` (error code). Not logged for ENOENT. |
| ipc | `consent.get`, `consent.grant`, `consent.revoke` | info | `status` only |
| ipc | `retention.save`, `database.delete` | info | counts / `ok`, `code` |
| ipc | `ipc.refused` | warn | `channel` (code) on an untrusted sender |
| import | `import.start` | info | none |
| import | `import.progress` | debug | `files_done`, `files_total` (not written at `info`) |
| import | `import.done` / `import.cancelled` | info | `files_seen`, `files_imported`, `files_failed`, `sessions`, `error_lines`, `skipped_total`, `durationMs` |
| import | `import.error` | error | `reason` (`no_worker`, `spawn_failed`, `worker_reported`, `worker_error`, `worker_exit`), plus `exit_code` for exit; error fields for spawn/worker errors |
| import | `import.source_synced_persist_failed`, `import.last_synced_persist_failed` | warn | none |
| worker | `worker.start`, `worker.done` (`files`, `failed`, `durationMs`), `worker.error` | info / error | |
| worker | `analysis.done`, `analysis.error` | info / error | counts, `duration_ms`, `reason` |
| worker | `retention.applied`, `retention.error` | info / error | `sessions_deleted`, `file_rows_deleted`, `reason` |
| import | `import.source_skipped` | warn | `index`, `reason` (a source folder missing or unreadable; skipped, never an error for the run) |
| import | `import.file_failed` | warn | `file_index`, `err_code`, `err_message` (strict redaction) |
| import | `import.lines_skipped` | info | `total`, `skipped_<reason>` counts |
| import | `import.untested_version` | info | `files` (count of imported files with a Claude Code version other than the tested 2.1.x; never the version text; not written when 0) |
| renderer | `renderer.error`, `renderer.unhandled_rejection` | error | `name` |

Consent events log the status code only, never paths or content. Revoke and grant write no history-related fields.

### 7.4 Per-sync skipped-line counts

`logLinesSkipped(importLog, summary.linesSkipped)` runs in the worker after the import completes:

- Reasons are normalised: text after the first `:` is dropped (`unknown_type:brand-new-thing` becomes `unknown_type`), non-`[A-Za-z0-9_]` characters removed, cut to 48 characters, `other` if empty. Counts for the same normalised reason are summed.
- One line per sync, only if the total is above zero: `import.lines_skipped` with `total` and `skipped_<reason>: n`. Nothing is written when nothing was skipped.
- Reasons come from the parser (for example `empty:<type>`, `ignored_system:<subtype>`, `ignored:<type>`, `unknown_type:<type>`, `turn_missing_timestamp`), so the text after the colon, which may be file-derived, never reaches the log.
- `import.done` additionally carries `skipped_total`, plus `error_lines`. It is emitted by main from the worker's summary. If the worker fails (`worker.error`), `import.lines_skipped` is not written, since it runs after a successful import loop.

### 7.5 Renderer-to-main log channel (`log:write`)

```mermaid
flowchart TD
    A["renderer: window.api.log.write(request)"] --> B["assertTrusted(sender)"]
    B -->|untrusted| X["throw 'Untrusted IPC sender'<br/>+ ipc.refused warn"]
    B --> C["handleLogWrite(input, getLogger('renderer'))"]
    C --> D{"object? level in error/warn/info? event is a code?"}
    D -->|no| R["rejected: nothing logged"]
    D -->|yes| E{"fields: object, not array, 8 entries or fewer?"}
    E -->|no| R
    E -->|yes| F["per field: key must be a code;<br/>keep boolean, finite number, code string;<br/>drop null, objects, free text, long strings"]
    F --> G["log[level](event, clean) as area 'renderer'"]
```

- Level may be `error`, `warn` or `info`. **`debug` is rejected.** Event must match `CODE_PATTERN`.
- `fields` may be omitted; if present it must be a non-array object with at most 8 entries (`LOG_WRITE_MAX_FIELDS`), otherwise the **whole request** is rejected. Individual bad fields are silently dropped. Renderer `null` values are dropped (they are not booleans, numbers or codes), unlike main-side `LogFields`.
- Rejection is silent: the IPC wrapper ignores the boolean result, so the renderer's promise resolves in every case except an untrusted sender.
- The area is always `renderer`; the renderer cannot choose it.
- The only sender in the app today is `main.tsx`: `window` `error` and `unhandledrejection` events call `log.write({ level: 'error', event, fields: { name } })`, where `name` is the thrown value's `.name` if it is a code, else `Error`. The message is never sent. Failures are swallowed (`.catch(() => {})` and a surrounding try/catch).
- Logs from the renderer still pass `emit`'s own field filter in main.

## 8. Not implemented / non-behaviours

- No in-app log viewer, no copy, export, share or upload of logs, and no "safe to share" statement.
- No error surfaced when the log folder is missing or `shell.openPath` returns an error string; the string is discarded.
- No creation of the log folder by Reveal or by opening the page.
- No Diagnostics page in recovery mode (IPC exists, UI does not), no schema-version detail on the recovery screen from this feature.
- No refresh or auto-update of the page values.
- No user-adjustable log level or file path in the UI. Level and file logging are environment controlled (`COGNIVO_LOG_LEVEL`, `COGNIVO_LOG_TO_FILE`).
- No log deletion in-app. Logs are kept by Delete database and Recovery reset (`reset.ts` "never touches settings, logs").
- Rotation is by size and count only (about 5 MB at most for the default); no age-based deletion, and no retention-setting link.
- No log writes from the renderer other than uncaught errors and unhandled rejections. No renderer `debug` level.
- No path, file name, line number or message text from a failed file is logged. Only `file_index`, code and redacted message.
- A failed file write does not retry for the life of that logger instance (the `fileBroken` flag has no reset).
- Diagnostics handlers do not log (apart from `ipc.refused`).

## 9. Differences from the spec

| Spec | Code |
|---|---|
| Log records the error code and message with paths and quoted text removed | Matches, via `redactFileErrorMessage`. It also removes digit runs, line/column/position numbers and token text, more than the spec says. |
| Does not record the file path or line numbers | Matches (`file_index` only, a 0-based index not a line number). |
| Per sync, counts of lines skipped per reason code | Matches (`import.lines_skipped`); reason codes are normalised (text after `:` dropped). |
| Acceptance "Met (code read)" | Confirmed. Note the spec's manual check says Reveal opens the real folder; tests stub `shell.openPath`. |
| Spec is silent on recovery | IPC works in recovery (`dbSchemaVersion: null`), but the recovery UI does not link to the page. |
| Spec is silent on a missing folder | Reveal fails silently (5, 6). |

## 10. Source map

| Topic | File |
|---|---|
| Handlers | `src/main/ipc/diagnostics.ts`, `src/main/ipc/log.ts` |
| Registration, `assertTrusted`, recovery set | `src/main/ipc/index.ts` (`registerCommonIpc`, `registerRecoveryIpc`), `src/main/ipc/guard.ts` (`withDb`) |
| Logger, redaction, rotation | `src/main/logging/logger.ts`, `src/main/logging/main-logger.ts` |
| Shared types | `src/shared/log-types.ts`, `src/shared/contract/app.ts` (`DiagnosticsInfo`, channels), `src/shared/contract/log.ts` (`LogWriteRequest`) |
| Preload | `src/preload/index.ts` |
| Page | `src/renderer/src/features/settings/diagnostics/Diagnostics.tsx` |
| Renderer error reporting | `src/renderer/src/main.tsx` |
| Import logging | `src/main/worker/runner.ts`, `src/main/worker/import-worker.ts`, `src/main/domains/importer/import.ts` (`onFileFailed`), `src/main/domains/importer/skip-log.ts` |
| Boot and process events | `src/main/app/index.ts`, `src/main/app/boot.ts`, `src/main/store/connection.ts` |
| Product intent | [Diagnostics_Spec.md](Diagnostics_Spec.md) |
| Tests | `tests/unit/logger.test.ts`, `tests/unit/ipc-log.test.ts`, `tests/unit/import-failure-log.test.ts`, `tests/unit/ipc-consent.test.ts` (diagnostics block), `src/renderer/src/features/settings/Settings.test.tsx` (Diagnostics), `tests/e2e/logging.spec.ts`, `tests/e2e/consent-flow.spec.ts`, `tests/e2e/recovery.spec.ts` |

## 11. Interactions with other features

| Feature | Interaction |
|---|---|
| Consent | Diagnostics is not gated. Consent events log the status code only. A `syncStartCount` e2e helper counts `import.start` lines in the log to prove Grant starts no sync. |
| Sync / import | Writes `import.*`, `worker.*`, `analysis.*`, `retention.*` events (7.3). Failed files and skipped lines are logged as codes and counts only. |
| Delete database | Logs `database.delete` with `ok` and `code`. Keeps the logs folder. The page's schema value is unavailable during the reset window (`withDb`). |
| Recovery | Logs boot failure codes. Common IPC (including Diagnostics and `log:write`) is registered, but the Recovery UI does not present Diagnostics. Reset keeps logs. |
| Retention | Worker logs `retention.applied` counts. Retention does not affect log files. |

## 12. Rules for changing this feature

1. Never add a way for the renderer to pass a path or folder to Reveal. Keep `handleDiagnosticsReveal` free of request arguments.
2. Never log free text. New fields must be numbers, booleans, `null` or `code(...)`/`codeOr(...)` values. Keep the runtime filter in `emit` and `handleLogWrite`.
3. Any new error message that could contain file content or paths must use `redactFileErrorMessage` (or not be logged). Do not widen `errorFields` to log messages of generic errors.
4. Do not add a "safe to share" claim to the page without a redaction audit and a leak test like `tests/e2e/logging.spec.ts`.
5. If a Diagnostics link is added to the recovery screen, handle the `null` schema version and a missing log folder.
6. Update this document and the tests listed in section 10 together.
