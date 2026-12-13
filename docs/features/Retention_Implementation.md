# Retention: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#10-source-map). [Retention_Spec.md](Retention_Spec.md) is product intent only; where code differs, the code is described. Behaviour not found in code is listed under [Not implemented / non-behaviours](#9-not-implemented--non-behaviours).

## 1. Summary

- Retention is one setting, `retention.days` (`null` = Forever, otherwise a whole number 1 to 36500), stored in `settings.json` and owned by the **main process**.
- Retention works on **whole sessions**. A session expires when `COALESCE(ended_at, started_at) < cutoff`, where `cutoff = now - days * 86 400 000 ms`. Sessions with neither timestamp are never deleted.
- Retention is enforced in three places:
  1. **On save of a shorter period** (`retention:save`): deletes expired rows immediately, in the main process.
  2. **During every sync** (import worker): files older than the cutoff are not read, and sessions touched by the import whose last activity is older than the cutoff are deleted.
  3. **After every sync** (worker `retain()`): a final sweep via `applyRetention`, on success, failure and cancel paths.
- There is **no separate "delete now" action**. "Delete now" is what saving a shorter period does, after a typed-`DELETE` confirmation.
- **Lengthening deletes nothing.** It raises the "Sync now to read your history. Last synced <age>." with a `Sync now` button prompt (only if sources exist); a sync then re-imports whatever is still on disk.
- Retention does **not** depend on consent: get, preview and save work in every consent state, including `revoked`.
- Retention only deletes database rows. It never touches Claude's history files.

## 2. State model

### 2.1 Stored value

`settings.retention` (`src/main/domains/settings/settings-store.ts`):

| Field | Type | Notes |
|---|---|---|
| `days` | `number \| null` | `null` = Forever (default). Store validator: `null` or a positive integer. |

- Defaults: `{ days: null }`.
- On read (`parse`): `retention` missing, not an object, or `days` not `null`/positive integer (e.g. `0`, `-3`, `2.5`, `"30"`) becomes `null`. The rest of the file is kept (only an invalid `consent` block resets the whole file).
- `setRetention` throws `RangeError('invalid_retention_days')` for anything not `null`/positive integer. Note the store has **no upper bound**; the 36500 limit lives in `domains/retention/operations.ts` (and the renderer).
- `revokeConsent` keeps retention (unit test `settings-store.test.ts`). Deleting the database keeps the setting (`DeleteDatabase` copy and its test: "Keeps consent, sources, the retention setting and logs").
- Writes go through the store's atomic temp-file-then-rename update.

### 2.2 Direction (derived per request)

`directionOf(current, next)` in `src/main/domains/retention/operations.ts`. `null` is the longest period.

| current | next | direction |
|---|---|---|
| equal (including `null`/`null`) | same | `same` |
| any | `null` | `longer` |
| `null` | number | `shorter` |
| number | smaller number | `shorter` |
| number | larger number | `longer` |

### 2.3 Expiry rule

`EXPIRED = COALESCE(ended_at, started_at) < ?` (`src/main/domains/retention/apply.ts`), compared as ISO strings with `cutoff.iso`.

- A session with recent activity is kept in full, including its older messages (unit test: "an old start with recent end is kept in full").
- `ended_at` NULL falls back to `started_at`. Both NULL: never counted, never deleted.
- `cutoffFor(days)` returns `null` for `null`, non-finite or `<= 0`. A `null` cutoff means nothing is deleted anywhere.

## 3. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Main | `SettingsStore` (`getRetention`, `setRetention`, `getSources`, `setSourcesChangedSinceSync`) | Persist and validate the value; hold the "Sync now" prompt flag. |
| Main | `src/main/domains/retention/apply.ts` | Pure Node + better-sqlite3 (no Electron): `cutoffFor`, `previewRetention`, `deleteSessions`, `applyRetention`. |
| Main | `src/main/domains/retention/operations.ts` | Handlers `getRetentionSetting/Preview/Save`, `parseDays`, `directionOf`, `MAX_RETENTION_DAYS = 36500`. |
| Main | `src/main/ipc/index.ts` | Registers `retention:get/preview/save` (each `assertTrusted`); preview and save wrapped in `withDb(isResetting, ...)`; logs `retention.save` with `ok`, `sessionsDeleted` or the error code. |
| Main | `src/main/app/index.ts` | Passes `getRetentionDays: () => settings.getRetention().days` to the import runner. |
| Main | `worker/runner.ts` | Reads `getRetentionDays` at every `start()` (a snapshot for that run; falls back to `null` if the getter throws). `shutdown()` is used by save. |
| Worker | `worker/import-worker.ts` | `retain()` sweep after recompute, on both success and error paths. Logs counts only (`retention.applied`, `retention.error`). |
| Importer | `importer/import.ts` | Skips old files and deletes touched-but-expired sessions during import. |
| Preload | `src/preload/index.ts` | `retention.get()`, `preview(days)` => `{days}`, `save(days, confirm)` => `{days, confirm}`. |
| Renderer | `data-privacy/Retention.tsx` | The only UI. Options, validation, preview, two confirm dialogs, "Sync now" banner. |
| Renderer | `DataPrivacy.tsx` | Mounts `<Retention run onChanged>`; `onChanged` bumps a counter so stored-data figures reload. |

## 4. IPC contract

Defined in `src/shared/contract/data.ts` (`IPC_CHANNELS`, `Api.retention`).

| Channel | Renderer call | Wire payload | Success result | Failure codes |
|---|---|---|---|---|
| `retention:get` | `retention.get()` | none | `{ days: number \| null }` | none (no consent check, no `withDb`) |
| `retention:preview` | `retention.preview(days)` | `{ days }` | `{ ok: true, sessionsToDelete, direction }` | `invalid_days` |
| `retention:save` | `retention.save(days, confirm?)` | `{ days, confirm }` | `{ ok: true, sessionsDeleted, direction }` | `invalid_days`, `confirmation_required`, `sync_running` |

Input rules (`parseDays`): the payload must be an object with a `days` key. `days` must be `null`, or a JS number that is an integer in `[1, 36500]`. Everything else (`0`, negatives, fractions, `NaN`, `Infinity`, strings, `36501`, missing key, `null` payload) returns `invalid_days`.

Notes:
- `sessionsToDelete` is only non-zero when `direction === 'shorter'`. For `longer` and `same` it is always `0`.
- Results never contain paths or titles (unit test `never returns paths or titles`).
- `confirm` is a free value; only the exact string `'DELETE'` satisfies it (case sensitive).
- Unexpected thrown errors (not `RangeError`) reject the IPC promise.

## 5. Scenarios and workflows

### 5.1 Renderer decision flow (Save retention button)

Options: Forever, 30, 90, 180, 365 days, Custom (`OPTIONS` in `Retention.tsx`). Custom opens a text input.

- On mount: `retention.get()`. The choice maps to a preset if the value equals 30/90/180/365, otherwise `custom` with the number prefilled. Failure shows "The current retention setting could not be loaded." (Save stays disabled because `loaded` is false).
- Custom validation (`parseCustom`): trimmed text must match `^\d+$` and be 1 to 36500. Else inline error "Enter a whole number of days from 1 to 36,500." and Save disabled. Examples rejected: empty, `0`, `1.5`, `-3`, `1e2`.
- `canSave = loaded && !customInvalid && !unchanged && !busy`. `unchanged` means the picked value equals the stored one (so choosing Custom `30` when 30 is stored is "unchanged").
- Switching option while `busy` is ignored; switching clears the error and the "saved longer" banner.

```mermaid
flowchart TD
    A[Click Save retention] --> B["preview(picked): retention:preview"]
    B -->|"ok false (invalid_days)"| E1["Inline error:<br/>'Enter a whole number of days from 1 to 36,500.'"]
    B -->|throws| E2["Inline error:<br/>'Retention could not be saved. Nothing was changed. Try again.'"]
    B -->|"direction same"| N["Nothing happens (busy cleared)"]
    B -->|"direction longer"| L["Dialog 'Keep data ... ?' (Save / Cancel)"]
    B -->|"shorter and sessionsToDelete > 0"| D["Dialog 'Delete N sessions?'<br/>typed DELETE required"]
    B -->|"shorter and sessionsToDelete = 0"| S["save(picked) with no confirm, no dialog"]
    L -->|Save| SL["save(days) no confirm"]
    D -->|"Delete (DELETE typed)"| SD["save(days, 'DELETE')"]
    L -->|Cancel| X["pending cleared, nothing saved"]
    D -->|Cancel| X
```

Dialog details:
- **Delete dialog** (`kind: 'delete'`): title `Delete N session(s)?` (count formatted, singular for 1), destructive, `typedConfirmation="DELETE"`. States N sessions with last activity older than the days will be permanently deleted with all their messages. Lists what is kept (recent sessions in full, consent, sources, logs) and that Claude's history files are not modified. If consent is not granted it adds "Consent is not granted, so this deletes now and shapes the next sync." The e2e test asserts the confirm button stays disabled for `delete` (lowercase) and `DELET`, enabled only for `DELETE`.
- **Longer dialog** (`kind: 'longer'`): title `Keep data forever?` or `Keep data for N days?`, confirm `Save`, text "Nothing is deleted now." and that the next sync re-imports sessions still in Claude's files.
- If `save` fails inside a dialog the error banner is shown inside the dialog and the dialog stays open; on success the dialog closes.
- The picked value is the one previewed; the Delete dialog count is a snapshot from the preview.

### 5.2 Save: main-process flow

```mermaid
sequenceDiagram
    participant R as Renderer
    participant H as saveRetentionChange
    participant RN as ImportRunner
    participant S as SettingsStore
    participant DB as SQLite (write conn)
    R->>H: retention:save {days, confirm}
    H->>H: parseDays (invalid_days on bad input)
    H->>H: direction = directionOf(stored, days)
    alt same
        H-->>R: ok, sessionsDeleted 0, direction same (nothing persisted, no shutdown)
    else shorter with count > 0 and confirm != 'DELETE'
        H-->>R: confirmation_required (nothing changed)
    else proceed
        H->>RN: await shutdown()
        Note over RN: cancels a running sync, waits up to 3 s, then terminates the worker
        H->>RN: status()
        alt state is running
            H-->>R: sync_running (nothing changed)
        else not running
            H->>S: setRetention({days})
            alt shorter
                H->>DB: applyRetention(cutoff): delete sessions + source_files in chunks
            else longer and sources exist
                H->>S: setSourcesChangedSinceSync(true)
            end
            H-->>R: ok, sessionsDeleted, direction
        end
    end
```

Facts:
- The confirmation gate recounts on the **write** connection at save time (`countFor(d.db, ...)`), not trusting the preview. A save with `confirm: 'DELETE'` but zero expired sessions is allowed; a save without `'DELETE'` and a non-zero count is refused with `confirmation_required`.
- `confirmation_required` UI text (only reachable if the count changed between preview and save): "This change needs confirmation. Save again to review it." For a `shorter` save with 0 sessions at preview time that became non-zero, the user lands here with no dialog; saving again previews again and shows the dialog.
- There are **no awaits** between the `runner.status()` check and the delete, so no sync can start in between (code comment).
- Settings are persisted **before** the delete.
- `RangeError` from `setRetention` maps to `invalid_days`; other errors reject.
- Shorter save with `days` set but `cutoffFor` null cannot happen (days is validated 1+).
- Log line: `retention.save` with `ok` and `sessionsDeleted`, or `code`.

### 5.3 Forever

- Selecting Forever when a number is stored is `longer`: Delete nothing; "Keep data forever?" dialog; setting becomes `null`; prompt raised if sources exist.
- Selecting Forever when already Forever is `unchanged`: Save is disabled.
- With `null`, `cutoffFor` returns `null`: imports and the worker sweep never delete anything.

### 5.4 Preset or custom period, shorter

Forever to 30 days, or 90 to 30 days, etc.

1. Preview returns the count of sessions whose last activity is before `now - days`.
2. Count > 0: Delete dialog, typed `DELETE`, then `save(days, 'DELETE')`.
3. Count = 0: saved straight away without a dialog and without a confirm token.
4. Main stops any running sync, persists the new days, deletes expired sessions and their `source_files` rows.
5. UI: `current` updated, polite announcement "Retention saved. Keeping data for N days.", `onChanged()` reloads stored-data figures, `run.refresh()`.

### 5.5 Longer period

Examples: 30 to 90, 30 to Forever, or Custom 400 from 365.

1. Preview returns `direction: 'longer'`, count 0.
2. "Keep data ..." dialog; no typed confirmation.
3. Save: runner shutdown (see 6.3), persist, delete nothing, and `setSourcesChangedSinceSync(true)` **only when at least one source exists**.
4. UI shows an info banner. If consent is granted it has a "Sync now" button (disabled while a sync is running) and the text "Retention saved. Sync now to bring back sessions inside the new period that are still in Claude's files." If consent is not granted: "Retention saved. Sessions inside the new period come back on the first sync after consent is granted." (no button).
5. A sync (manual or startup) re-imports. Files older than the old cutoff were never given `source_files` rows when they were skipped, so they are imported if still on disk. Sessions whose files Claude already removed are not restored (e2e: `sess-gone`).
6. The prompt flag is cleared by the runner when a sync completes for the same sources (`worker/runner.ts`, `if (same) setSourcesChangedSinceSync(false)`); the Sources page text "Sync now to read your history. Last synced <age>." with a `Sync now` button disappears (e2e).

### 5.6 Unchanged / same

Renderer: Save disabled. If the IPC is called directly with the stored value: preview returns `same` with 0, and save returns `{ ok: true, sessionsDeleted: 0, direction: 'same' }` without shutting down the runner, persisting, or touching data. The UI's `onSave` also returns silently on a `same` preview.

### 5.7 Behaviour by consent state

```mermaid
flowchart TD
    A[Retention action] --> B{consent granted?}
    B -->|yes| C["Normal flow. Longer banner shows Sync now."]
    B -->|"no (not_granted, revoked, outdated)"| D["Same handlers, no consent check.<br/>Shorter save deletes immediately<br/>after the same typed DELETE.<br/>Longer banner has no button."]
    D --> E["No sync will run until consent is granted,<br/>so nothing enforces retention automatically.<br/>The stored value shapes the next sync."]
```

- Handlers (`get`, `preview`, `save`) have no `getConsentState` call. Unit tests: `get works in every consent state`, `works when consent is revoked`, `deletes immediately when consent is revoked`.
- The Retention panel adds "Consent is not granted. Saving a shorter period deletes immediately, and nothing enforces retention automatically while no sync runs. The setting shapes the next sync."
- Contrast: `data:summary` (used for the stored-data figures and refreshed through `onChanged`) returns `no_consent` unless granted, so the figures stay hidden even though retention can delete.
- Because `revokeConsent` and re-grant never clear retention, the stored `days` applies the next time a sync runs.

### 5.8 Interaction with sync (during a sync run)

The runner snapshots `getRetentionDays()` at `start()`. The worker then:

```mermaid
flowchart TD
    A["start(): retentionDays snapshot"] --> B["importHistory: cutoff = cutoffFor(days, t0)"]
    B --> C{"for each file"}
    C -->|"cutoff and file mtime < cutoff.ms"| D["Not read, no source_files row.<br/>summary.filesExcluded++"]
    C -->|"unchanged size/mtime"| E[skipped]
    C -->|otherwise| F[importFile]
    F --> G{"cutoff set?"}
    G -->|"session last activity < cutoff.iso"| H["deleteSessions([sessionId])<br/>session not counted as upserted"]
    G -->|no| I[kept]
    D --> J["worker: recompute stale analysis"]
    E --> J
    H --> J
    I --> J
    J --> K["retain(): applyRetention(cutoff.iso)<br/>(skipped when cutoff is null)"]
    K --> L["post done"]
```

- The file-level check uses **file mtime** as a cheap pre-filter. The authoritative rule is still session last activity: a recent file whose session's `COALESCE(ended_at, started_at)` is old is imported and then deleted in the same run.
- `retain()` runs after `recompute` on `done` and on the error path. It logs only counts. A failing sweep logs `retention.error` (reason `retention_failed`) and does not fail the run.
- Retention change while a sync runs: see 6.3.
- The setting is read once per run; a change saved mid-run does not affect that run (save first stops it).

### 5.9 Interaction with Delete database

- Delete database keeps `settings.json`, so `retention.days` survives. After relaunch the normal startup sync re-imports under the stored cutoff, so expired sessions stay excluded (SETTINGS_SPEC; consistent with code: the cutoff is recomputed from the stored days, there is no stored cutoff timestamp).
- `retention:preview` and `retention:save` are wrapped in `withDb(isResetting, ...)`, so they do not run while a reset is in progress. `retention:get` is not wrapped (settings only). See `src/main/ipc/index.ts` for the exact refusal shape.

### 5.10 Interaction with Stored-data summary

- Summary (`src/main/store/repositories/stored-data-summary.ts`) reports figures including sessions with neither `ended_at` nor `started_at`, with the comment "retention never deletes them". The Data & privacy copy says "Retention never removes these".
- After a successful save, `onChanged()` increments a counter in `DataPrivacy` so the figures reload.
- The summary is consent-gated; retention is not (see 5.7).

## 6. Edge cases and guarantees

### 6.1 Validation

- Renderer: custom text `^\d+$`, 1 to 36500; leading zeros (`007`) pass (`Number('007')` = 7). Whitespace is trimmed.
- Main: integer in `[1, 36500]` or `null`, enforced by `parseDays` on both preview and save, so a modified renderer cannot exceed the bound.
- Store: positive integer or `null` only (no upper bound).

### 6.2 What is deleted and kept

Deleted per expired session (`deleteSessions`): `source_files` rows for the session, then the `sessions` row. Child tables (messages, cost, rollups and so on) are removed by `ON DELETE CASCADE` foreign keys on `session_id` (unit test `cascades cost and rollup rows`). Main and subagent file rows go together; a subagent-only session is removed; deleting file rows alone never deletes sessions.

Kept: consent, sources, the retention setting, logs, recent sessions (in full), sessions without timestamps, and every history file on disk.

### 6.3 Atomicity and races

- Deletion is done in chunks of up to 500 session ids (`CHUNK = 500`; batch size is clamped to 1..500), **one transaction per chunk**. There is no single transaction around the whole delete, so a failure part-way leaves earlier chunks deleted. Unit test: more than 1000 sessions batched.
- The setting is persisted before the delete and not rolled back if the delete throws. In that case `retention:save` rejects, the UI shows "Retention could not be saved. Nothing was changed. Try again." even though the new days is stored and some sessions may be gone (see 9).
- A running sync is cancelled by `runner.shutdown()` (cancel flag, wait up to 3000 ms, then `worker.terminate()`). This happens for **every non-`same` save that passes the confirmation gate**, including a longer save and a shorter save that deletes nothing, not just deleting saves.
- After shutdown, if `status().state === 'running'` (a sync restarted), the save is refused with `sync_running` and nothing changes. Renderer text: "A sync started. Try again in a moment." Unit tests cover both paths.
- A sync that starts after the save sees the new days.

### 6.4 Errors

| Situation | Result | UI |
|---|---|---|
| Bad days | `invalid_days` | "Enter a whole number of days from 1 to 36,500." |
| Shorter, count > 0, no `DELETE` | `confirmation_required`, nothing changed | "This change needs confirmation. Save again to review it." |
| Sync running after shutdown | `sync_running` | "A sync started. Try again in a moment." |
| IPC throws | rejection | "Retention could not be saved. Nothing was changed. Try again." |
| `retention:get` fails | rejection | "The current retention setting could not be loaded." |
| Worker sweep fails | logged `retention.error`; run continues | none |

## 7. Interactions with other features (summary)

| Feature | Interaction |
|---|---|
| Consent | Retention ignores consent. Revoke/re-grant keep the value. Not granted: shorter saves delete immediately; longer shows a banner without Sync now. |
| Sources and sync | Sync reads the setting at start, skips old files, deletes expired sessions, sweeps after finishing. Save stops a running sync. Longer sets `sourcesChangedSinceSync` when sources exist. Removing or adding sources does not alter retention. |
| Delete database | Setting survives; excluded sessions stay excluded after the re-import. Preview and save blocked while resetting (`withDb`). |
| Stored-data summary | Reloaded after a change; unlike retention it requires consent. |
| Diagnostics/logs | `retention.save` (ok, sessionsDeleted or code), `retention.applied` (counts), `retention.error`. No paths or titles. |

## 8. Tests

| File | Covers |
|---|---|
| `tests/unit/retention.test.ts` | `cutoffFor`; last-activity rule; NULL fallbacks; cascade; file rows; chunking over 1000 sessions; Forever deletes nothing. |
| `tests/unit/ipc-retention.test.ts` | `data:summary` gating; get in every consent state; preview directions and counts; `invalid_days` list; save confirmation, persistence, no-op `same`, longer prompt only with sources, refused saves leave the prompt alone, revoked consent, shutdown before delete, `sync_running`, `RangeError`, no paths. |
| `tests/unit/settings-store.test.ts` | Default `null`; `setRetention` validation; revoke keeps retention. |
| `tests/unit/import-runner.test.ts`, `importer.test.ts`, `import-worker.test.ts` | Import-side behaviour (check these before changing the worker or importer). |
| `src/renderer/.../DataPrivacy.test.tsx` (`describe('Retention')`) | Panel rendering, save/preview wiring, dialogs. |
| `tests/e2e/retention.spec.ts` | Shorten with typed `DELETE` (3 sessions), keep recent in full, lengthen to Forever with prompt and re-import of only files still on disk; fresh import with 30 days never imports old sessions. |

## 9. Not implemented / non-behaviours

- No separate "delete now" / "run retention now" button or IPC channel. Deletion happens only on save of a shorter period, during sync, and after sync.
- No scheduled or timer-based retention. With consent not granted (no sync), nothing enforces it automatically.
- No per-message, per-project or per-source retention. Messages of a kept session are never trimmed.
- No undo, backup or soft delete. No export before delete.
- No stored cutoff timestamp. The cutoff is recomputed from `days` and the current time at each use (SETTINGS_SPEC wording "remembered" is satisfied by remembering `days`).
- No consent check in any `retention:*` handler.
- No upper-bound validation in `SettingsStore.setRetention` (only in IPC and renderer).
- No transaction spanning "persist setting + delete rows"; no rollback of the setting if the delete fails, and a failure message in the UI says "Nothing was changed" regardless.
- Preview does not return the oldest/newest dates or token/cost figures, only `sessionsToDelete` and `direction`.
- `sessionsToDelete` is `0` for `longer`/`same` by design, not an estimate of sessions to be restored. No count of sessions a longer period will bring back is computed.
- Retention never modifies Claude's history files and does not delete logs, sources or consent.
- The renderer does not auto-start a sync after a longer save; the user must press Sync now (or a later startup sync runs).
- Revoke/outdated states do not hide the Retention panel.

## 10. Source map

| Area | File |
|---|---|
| Settings store | `src/main/domains/settings/settings-store.ts` |
| Core delete logic | `src/main/domains/retention/apply.ts` |
| IPC handlers | `src/main/domains/retention/operations.ts` |
| IPC registration/logging | `src/main/ipc/index.ts` |
| Runner wiring | `src/main/app/index.ts` (`getRetentionDays`), `src/main/worker/runner.ts` |
| Worker sweep | `src/main/worker/import-worker.ts`, `src/main/worker/messages.ts` |
| Importer pre-filter and per-session delete | `src/main/domains/importer/import.ts` |
| Schema (cascades) | `src/main/store/migrations/0000_init.sql` |
| Stored-data summary | `src/main/store/repositories/stored-data-summary.ts` |
| Contract and preload | `src/shared/contract/data.ts`, `src/preload/index.ts` |
| UI | `src/renderer/src/features/settings/data-privacy/Retention.tsx`, `DataPrivacy.tsx` |
| Tests | see section 8 |

## 11. Rules for changing the feature

1. Keep [Retention_Spec.md](Retention_Spec.md) and this behaviour consistent; update this file in the same change.
2. Keep the expiry rule identical in all three enforcement places. They share `EXPIRED`, `cutoffFor`, `deleteSessions`; do not add a second definition.
3. Never delete while a sync can write: keep `runner.shutdown()` then the synchronous `status()` check with no `await` before the delete.
4. Keep the typed-`DELETE` gate on the main side (do not rely on the renderer dialog), and keep the recount on the write connection.
5. Keep validation in `parseDays` authoritative; if you change `MAX_RETENTION_DAYS`, change `MAX_DAYS` in `Retention.tsx` too (they are duplicated) and consider the store validator.
6. Keep handlers free of Electron imports and free of paths/titles in results and logs (counts and codes only).
7. Keep retention independent of consent unless the product decision changes; update the not-granted copy and tests together.
8. Deleting rows must stay cascade-correct: a new table keyed to a session needs `ON DELETE CASCADE` (or explicit deletion in `deleteSessions`) and a retention test.
9. Changing the worker/importer order (recompute, then `retain()`) needs the import-worker and e2e tests re-run.
10. Add or update unit tests in `tests/unit/ipc-retention.test.ts` and `retention.test.ts`, and the e2e spec for any user-visible flow change. After code changes run `graphify update .`.
