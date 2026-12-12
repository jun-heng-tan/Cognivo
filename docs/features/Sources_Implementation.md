# Sources: implemented flow reference

Scope: what the code in this repo does today for **Sources** (managing the folders Cognivo reads). Every statement is backed by a file listed in [Source map](#11-source-map). Where the product spec ([Sources_Spec.md](Sources_Spec.md)) and the code differ, the code is described and the difference is noted in [Differences from the spec](#10-differences-from-the-spec). Behaviour not found in code is listed under [Not implemented / non-behaviours](#9-not-implemented--non-behaviours).

The sync runner (start gating, worker pipeline, progress, cancel, stamping internals) is documented in [Sync_Implementation.md](Sync_Implementation.md). This file only states what Sources needs from it. Consent rules are in [Consent_Implementation.md](Consent_Implementation.md).

## 1. Summary

- A **source** is a saved folder path (normally a `.claude` folder). Sources live in `settings.json` (`settings.sources`), owned by the **main process**. The renderer never stores them.
- Source management is: default suggestion, browse, add, remove, list, and first-run `completeSetup`.
- **Adding or removing a source never starts a sync.** The only source code path that starts one is `sources:completeSetup` (first run, once).
- **Removing a source never deletes imported data** (it only edits the setting).
- Adding or removing sets the single flag `sourcesChangedSinceSync`, which shows "Sync now to read your history. Last synced <age>." with a `Sync now` button on the Sources & sync page. When no source has any session files it reads "No history found yet. Use Claude, then sync." instead (the button stays).
- **A source is checked once, when the user confirms it** (Continue in setup, Add on the page). Nothing is validated while typing. The status and file count found at that moment are saved with the source and are not re-checked.
- Folders that are missing, unreadable or empty are **allowed**; only empty input, duplicates and nested folders are rejected. A saved source is in one of three states: Not found (missing or unreadable), No history yet, Found.
- Main returns codes only; the renderer picks the message text.
- Only `sources:list` and `sources:completeSetup` check consent in main. The other channels do not (see 4.8).
- There is no `sources:validate` channel: `sources:add` and `sources:completeSetup` run `validateSource` in main and return its code.

## 2. Data model

### 2.1 Stored (`settings.json`, `src/main/domains/settings/settings-store.ts`)

| Field | Type | Notes |
|---|---|---|
| `sources[]` | `{ id: string, path: string, lastSyncedAt: string \| null, status?: 'found' \| 'no_history' \| 'not_found', sessionFiles?: number }` | `path` is the **normalised** user path, not the resolved read folder. `id` is a random UUID (`randomUUID`). `status` and `sessionFiles` are recorded once when the source is confirmed; they are absent on sources saved before this existed |
| `sourcesChangedSinceSync` | boolean | default `false`; only the literal `true` is read as true |
| `lastSyncedAt` | ISO string, optional | global last finished sync; written by the runner, not by Sources code |

### 2.2 Parsing and persistence

- `parseSources` (used when reading the file **and** on every `setSources` write): non-array becomes `[]`; an item is dropped unless it is an object with a non-empty string `id` and a non-empty string `path`; `lastSyncedAt` that is not an ISO-parseable string becomes `null`; `status` and `sessionFiles` are kept only as a valid pair (a known status with a non-negative integer count), otherwise both are dropped. (Unit test "falls back per field for invalid sub-fields".)
- `sourcesChangedSinceSync` is `true` only when the stored value is the boolean `true`; any other value (for example the string `"yes"`) reads as `false`. `setSourcesChangedSinceSync(changed)` stores `changed === true`.
- A missing, unparseable or old-shaped `settings.json` falls back to defaults for the whole file (`sources: []`, flag `false`); see [Consent_Implementation.md](Consent_Implementation.md) 2.2.
- Each setter does read, merge, then an atomic write (temp file, then rename). A write failure throws to the IPC caller (no catch in the handlers), so the renderer sees a rejected call (see 6).
- Revoking consent keeps sources and the flag (unit test "revoke keeps sources, retention and the changed flag").
- Settings are untouched by a database delete (see 8).

### 2.3 What is read versus what is saved

| Concept | Where | Meaning |
|---|---|---|
| Saved path | `settings.sources[].path` | Normalised user input |
| Read folder (`resolvedRoot`) | `resolveSourceRoot(path).root` | Computed on demand, never saved |
| Status and file count | `sourceStatus(path)` | Scanned once on `sources:add` / `sources:completeSetup` and saved on the source. `sources:list` returns the saved values. A source saved without them is scanned once on its first list and the result is saved |

## 3. Components

| Layer | Piece | Role |
|---|---|---|
| Main | `src/main/domains/sources/paths.ts` | `normalisePath`, `resolveSourceRoot`, `defaultSourcePath` |
| Main | `src/main/domains/sources/validate.ts` | `validateSource` (codes and levels) |
| Main | `src/main/domains/sources/status.ts` | `sourceStatus`: one-time recursive `.jsonl` count, names only |
| Main | `src/main/domains/sources/operations.ts` | Pure handlers for the `sources:*` channels, `parsePathInput` |
| Main | `src/main/ipc/index.ts` | Registers channels, `assertTrusted` on each, builds `sourcesDeps` (home dir, `process.env`, `showFolderDialog`), wraps `sources:completeSetup` in `withDb(isResetting, ...)` |
| Main | `src/main/domains/settings/settings-store.ts` | Persistence and parsing of `sources` and the flag |
| Main | `src/main/app/index.ts` | `getSources` for the runner: `resolveSourceRoot(s.path).root` per saved source (dev override `COGNIVO_HISTORY_DIR`, unpackaged only, replaces the list) |
| Main | `src/main/worker/runner.ts` | Consumer: snapshots sources at start, stamps `lastSyncedAt`, clears the flag (see 7) |
| Preload | `src/preload/index.ts` | `ipc.sources.*`; wraps `path` and `id` into `{ path }` / `{ id }` objects |
| Renderer | `features/settings/sources-sync/SourcesSync.tsx` | Sources & sync page, `AddSource` dialog, remove dialog |
| Renderer | `.../SourcePathField.tsx` | Path input with placeholder, Browse button (shared with first-run setup). Shows no validation message |
| Renderer | `.../sourceMessages.ts` | Code to text, `canAdd` (non-blank) |
| Renderer | `features/consent/SourceSetupStep.tsx`, `ConsentModal.tsx` | First-run step 2 of the consent pop-up |
| Renderer | `app/Shell.tsx` | Routes to the page, passes `run` (`useImportRun`) and `refreshKey`, refreshes status when consent becomes granted |

## 4. Source management (main)

### 4.1 Path normalisation

`normalisePath(input, {homedir, cwd?})`:

1. Trim; empty gives `null`.
2. `~` becomes the home dir; a leading `~/` or `~\` is joined onto the home dir. Other `~` forms (for example `~user`) are not expanded.
3. A non-absolute path is resolved against `cwd` (default `process.cwd()`).
4. `resolve()` then trailing separators stripped (a Windows drive root such as `C:\` is kept).

`handleSources*` pass only `{homedir}` (no `cwd`), so relative input resolves against the main process working directory.

### 4.2 Read folder (`resolveSourceRoot`)

Checked in order; the first match wins.

| Order | Condition on the normalised path | Root | Kind |
|---|---|---|---|
| 1 | `<path>/projects` is a directory | `<path>/projects` | `claude_dir` |
| 2 | `basename(path) === 'projects'` and the path exists | the path | `projects_dir` |
| 3 | the path directly contains a `.jsonl` file | the path | `jsonl_dir` |
| 4 | none of the above | `<path>/projects` (even if missing) | `claude_dir` |

Note that rule 1 applies before rule 2: a folder named `projects` that itself contains a `projects` subfolder resolves to the inner one. The runner receives these roots, recomputed at each run start (`src/main/app/index.ts`).

### 4.3 Default path

```mermaid
flowchart TD
    A["sources:default"] --> B{"env.CLAUDE_CONFIG_DIR set<br/>and non-empty after trim?"}
    B -->|yes| C["path = trimmed CLAUDE_CONFIG_DIR"]
    B -->|no| D["path = homedir/.claude"]
```

- `env` is main's `process.env`; `homedir` is `os.homedir()`.
- It is a suggestion only: nothing is saved or checked, and the value is not normalised or validated by this call.
- Both the first-run `SourceSetupStep` and the Add source form call it. The default is the field's placeholder in both. Only the setup step also prefills it, and only when the field is still empty when the answer arrives. A failed call is ignored (no placeholder, field stays empty).

### 4.4 Validation (`validateSource(input, existing, opts)`)

Runs in main when the user confirms (`sources:add`, `sources:completeSetup`); never while typing.

```mermaid
flowchart TD
    A["input path"] --> B{"normalisePath is null?"}
    B -->|yes| E1["error / empty<br/>(normalised and resolvedRoot are empty strings)"]
    B -->|no| C["root = resolveSourceRoot(path)<br/>compare real paths of path and root<br/>with each existing source path and its root"]
    C --> D{"any pair equal?"}
    D -->|yes| E2["error / duplicate (returns at once)"]
    D -->|no| F{"any pair with one inside the other?"}
    F -->|yes| E3["error / nested"]
    F -->|no| G["sourceStatus(path)"]
    G --> H{"result"}
    H -->|not_found| W2["warning / not_found"]
    H -->|no_history| W4["warning / no_history"]
    H -->|found| OK["ok / ok"]
```

- Real paths use `realpathSync` where it works, else the plain path. So two paths reaching the same folder through a symlink are duplicates.
- Nesting uses a trailing-separator prefix test, so `/a/b` and `/a/bc` are not nested (unit test).
- Duplicate beats nested across all existing sources: a "same" match returns immediately, "nested" is only reported after every existing source was compared.
- A saved path that normalises to `null` is skipped in the comparison.
- The comparison covers both the typed path and its read root against each source's path and read root. So a path versus its own `projects` folder is `duplicate`, not `nested` (unit test and `ipc-sources` test).
- `resolvedRoot` is returned in every non-empty result.
- Checks that look at the disk read directory names and stat only; contents are never read.

### 4.5 Status scan (`sourceStatus`)

- Root from `resolveSourceRoot`. When the root is a directory: `found` with the recursive count of `.jsonl` files, or `no_history` when the count is zero.
- When the root is missing (`ENOENT` / `ENOTDIR`) but the typed path is itself a directory (a folder with no `projects` yet), the status is `no_history`. Any other missing path is `not_found`.
- Any other error (for example a permission error, including on a **nested** directory during the count) is `not_found`: missing and unreadable are one state.
- The scan is synchronous in main. It runs once per confirm (`sources:add`, `sources:completeSetup`), once inside `validateSource` for the same confirm, and once for a legacy source on its first list. The result is saved on the source; nothing re-checks it afterwards, not even a sync.

### 4.6 Codes, levels and messages

`validateSource` returns `{normalised, resolvedRoot, level, code}`; the add and setup results carry only the code, and text is chosen in `sourceMessages.ts`. Only a rejection (`empty`, `duplicate`, `nested`) is shown to the user, in the error banner under the field.

| Code | Level | Message (renderer) | Rejects the confirm |
|---|---|---|---|
| `ok` | ok | "Found session files." (not shown: a successful add closes the form) | no |
| `empty` | error | "Enter a folder, or use Browse." | yes |
| `duplicate` | error | "This folder is already one of your sources." | yes |
| `nested` | error | "This folder overlaps a source you already have: one is inside the other." | yes |
| `not_found` | warning | (saved, shown as the state "Not found"; text kept for the code) "This folder was not found. You can still add it. It is skipped until it exists, for example while a drive is offline." | no |
| `no_history` | warning | (saved, shown as the state "No history yet") "No history found here yet. You can add it anyway." | no |

Additional results and texts:

- `SourceAddResult` and `SourceCompleteSetupResult` can also return `invalid_input`. In the Add form it shows "That path could not be added. Check it and try again."; in setup it shows "Setup could not be saved. Check the folder and choose Continue to try again." (`no_consent` shares the setup text).
- A thrown IPC error on add shows "The source could not be added. Nothing was changed. Try again." (setup: "Setup could not be saved. Nothing was changed. Choose Continue to try again.").
- `canAdd(path)` is true for any non-blank input; the folder is judged only after the user confirms.

### 4.7 Field behaviour (`SourcePathField`)

- The field has a placeholder (the default path, once `sources:default` answers) and the optional hint. It shows no validation message and makes no IPC call while the user types.
- Add / Continue is disabled only while the input is blank or a call is in flight.
- A rejected confirm (`empty`, `duplicate`, `nested`, `invalid_input`) shows its message in an error banner and keeps the form or step open. Editing the field clears the banner.
- A successful add closes the form; the saved state ("Found", "No history yet", "Not found") then shows in the table.

### 4.8 Consent gating in main

| Channel | Consent check in main |
|---|---|
| `sources:list` | yes: `status !== 'granted'` returns `{ ok: false, error: 'no_consent' }` (it counts files) |
| `sources:completeSetup` | yes: `no_consent` unless `granted` |
| `sources:default`, `sources:browse`, `sources:add`, `sources:remove` | **no** |

The renderer shows the add and remove UI only when consent is granted, but main would accept `sources:add` / `sources:remove` in any consent state. `sources:add` reads the filesystem to scan the new source.

### 4.9 IPC input shape

`parsePathInput` accepts only an object with `path` a string of length at most 4096. Anything else is `null`:

- `sources:add` and `sources:completeSetup` return `{ ok: false, code: 'invalid_input' }`.
- `sources:remove` needs `{ id: string }`, else `invalid_input`.

An empty or whitespace string is a valid shape; it reaches validation and returns `empty`.

## 5. Flows

### 5.1 Add source

```mermaid
sequenceDiagram
    participant U as User
    participant UI as AddSource dialog
    participant M as Main sources handlers
    participant S as SettingsStore
    U->>UI: click Add source
    UI->>UI: form opens, field empty
    opt Browse
        UI->>M: sources:browse
        M-->>UI: path, or null when cancelled
    end
    U->>UI: type or paste path (nothing is checked)
    U->>UI: press Add (enabled when non-blank)
    UI->>M: sources:add with path
    M->>M: parsePathInput, then validateSource
    alt level is error
        M-->>UI: ok false, code
        UI->>UI: show message in banner, stay open
    else ok or warning
        M->>S: setSources(existing + new, with status and file count)
        M->>S: setSourcesChangedSinceSync(true)
        M-->>UI: ok true, id, path, code
        UI->>UI: reload list, run.refresh, close form
    end
```

Facts:

- Main validates on add; this is the only check. The saved `path` is `v.normalised`; `lastSyncedAt` starts `null`; `id` is a UUID; `status` and `sessionFiles` come from one `sourceStatus` scan at that moment.
- Warnings (`not_found`, `no_history`) are saved. A saved missing folder is shown as "Not found" and skipped by sync (see 7).
- Adding **always** sets the flag, including for the first source and for warning sources.
- The dialog closes on success; Cancel, Escape, the close button and an outside click close it with no save (not while a save is in flight); Enter submits only when the field is non-blank and not busy.
- Browse: main opens `dialog.showOpenDialog` with `openDirectory` (attached to the focused window if any). A cancel or empty selection returns `{ path: null }` and leaves the field unchanged. If the call throws, the form shows "The folder picker could not be opened. Type the path instead." (stays editable).
- The first `filePaths[0]` is the only one used.

### 5.2 Remove source

```mermaid
flowchart TD
    A["Click Remove on a row"] --> B["ConfirmDialog 'Remove this source?'<br/>shows the path and 'Removing this source does not delete its stored data. Sessions already imported stay in Cognivo until you delete them or retention removes them.'"]
    B -->|Cancel| Z["no change"]
    B -->|"Remove source"| C["sources:remove with id"]
    C --> D{"result"}
    D -->|ok| E["close dialog, reload list, run.refresh"]
    D -->|"code not_found"| E
    D -->|"invalid_input, or throw"| F["Inline error: 'The source could not be removed. Nothing was changed. Try again.' Dialog stays open"]
```

- Main: `invalid_input` for a missing or non-string `id`; `not_found` when no source has that id (the flag is **not** changed); otherwise the source is dropped from settings and the flag set to `true`, even when the list becomes empty.
- Imported rows, `source_files` checkpoints and the Claude folder are never touched.
- Re-adding the same folder later is allowed; it is a new source (new id, `lastSyncedAt: null`). Because file checkpoints are in the database, the next sync skips unchanged files (see [Sync_Implementation.md](Sync_Implementation.md)).
- Removing the last source leaves zero sources; the next start is refused with `no_sources`.
- The dialog is destructive-styled, and `busy` while the call is in flight.

### 5.3 List and page states

`sources:list` returns `{ id, path, lastSyncedAt, status, sessionFiles }` per saved source, in saved order, from the status saved at confirm (no scan). Page states (`SourcesSync.tsx`):

| State | Condition | UI |
|---|---|---|
| Consent not granted | `!granted` and consent state loaded | Only the text "Sources and syncing are unavailable until consent is granted. Your saved sources are kept." plus the "How syncing works" panel. `sources:list` is **not** called; no Sync button |
| Loading | granted, list pending | "Loading sources…" |
| Load error | list returned `ok:false` or threw | Error banner "The sources could not be loaded." with a "Try again" button (re-runs the list) |
| Empty | ready, 0 sources | Info banner with copy "No sources yet. Add your Claude folder (the .claude folder) so Cognivo has history to read. Nothing is synced until you add one." (the "Add source" button is in the Claude panel header, not here) |
| Table | ready, 1+ | Table "Claude sources" with columns Source (path), Status (Found / No history yet / Not found), Session files (the count for Found and No history yet, "Not available" for Not found), Last synced (relative time, or "Never"), Actions (Remove). The primary "Add source" button is at the top right of the Claude panel header (shown whenever the list loaded, including with 0 sources); there is no source count. Rows use the same small text size as the table header |
| Add dialog | `adding` | Modal dialog "Add source" (over the page, not inside the Claude panel) with a form holding the field "Claude folder" (placeholder: the default path), hint "Enter your .claude folder. Cognivo reads its projects subfolder. Adding a source does not start a sync.", Cancel and Add buttons in the dialog footer |
| Remove dialog | `removing` | see 5.2 |

Always shown in the Claude panel: "Sources are for Claude today. Support for other AI providers is planned: each provider will get its own section here." and "Only .jsonl history files under a source's projects folder are read. Removing a source keeps its data. A session found under two sources is stored once."

The "How syncing works" panel is always rendered (also without consent), above the Claude panel, and lists: runs automatically on every app start while consent is granted; Sync now on demand; one sync after first source setup; adding or removing never starts a sync and a running sync finishes with the sources it started with; no background sync and no pause switch (stops only when consent is revoked); a session still running has no cost yet.

The list is read again when: consent becomes granted, `refreshKey` changes (a run finished; Shell increments it), an add or remove completes, or "Try again" is used. The page also calls `run.refresh()` when it opens while granted, because the flag may have been set elsewhere (retention, re-grant).

### 5.4 Sources changed prompt and the flag

```mermaid
flowchart LR
    subgraph SetTrue["Flag set to true"]
        A1["sources:add (ok or warning)"]
        A2["sources:remove (id found)"]
        A3["consent:grant after revoked or outdated, if sources exist"]
        A4["retention:save to a LONGER period, if sources exist"]
    end
    subgraph SetFalse["Flag set to false"]
        B1["sources:completeSetup"]
        B2["runner: a done run whose source list is unchanged since start"]
    end
```

- `import:status` adds the stored flag to every status poll (`getImportStatus`).
- Prompt on the Sources page: `showPrompt = granted && !running && status?.sourcesChangedSinceSync === true`. Text "Sync now to read your history. Last synced <age>." with a `Sync now` button in an info banner. When no listed source has `sessionFiles > 0` (including an empty list) the text is "No history found yet. Use Claude, then sync." and the button stays. Hidden while a run is in progress; it returns after the run if the flag is still `true`.
- A cancelled or failed run leaves the flag as it was. A done run that began before an add or remove leaves it `true` (the list changed during the run). Details of the clear condition: [Sync_Implementation.md](Sync_Implementation.md).
- The prompt is only on the Sources & sync page (Overview does not use the flag). It does not start a sync, and startup sync does not read it.
- A first-ever consent grant and `completeSetup` do not raise it. Consent and retention only raise it when `sources.length > 0`; `sources:remove` of the last source raises it regardless.
- Tests: `SourcesSync.test.tsx` "Sync now prompt" (shown, no-history wording, hidden at false, hidden while running); `sources.spec.ts` (prompt appears after add, disappears after Sync now).

```mermaid
stateDiagram-v2
    [*] --> clean: flag false
    clean --> pending: add, remove, re-grant, longer retention
    pending --> pending: more changes
    pending --> clean: done run, list unchanged since start
    pending --> pending: cancelled or failed run
    clean --> clean: completeSetup (sets false)
```

### 5.5 First-run setup (`sources:completeSetup`)

Triggered by the consent pop-up (see [Consent_Implementation.md](Consent_Implementation.md)). `ConsentModal.grant()` calls `onGrant`, then `needsSetup()`: it shows the setup step only when it is not a policy re-consent (`skipSetup` false) and `sources:list` answers `ok` with zero sources. If the list call throws, setup is skipped silently (the user is not blocked).

```mermaid
sequenceDiagram
    participant UI as SourceSetupStep
    participant M as Main (withDb guard)
    participant S as SettingsStore
    participant R as ImportRunner
    UI->>M: sources:default
    M-->>UI: CLAUDE_CONFIG_DIR or home/.claude (prefill)
    UI->>M: sources:completeSetup with path
    M->>M: consent granted? else no_consent
    M->>M: zero sources? else already_setup
    M->>M: parsePathInput? else invalid_input
    M->>M: validateSource(path, []) error => code
    M->>S: setSources([one source, lastSyncedAt null, status, file count])
    M->>S: setSourcesChangedSinceSync(false)
    M->>R: start()
    R-->>M: started true or false
    M-->>UI: ok true, started
    UI->>UI: onFinish
```

- Check order: consent, then `already_setup`, then shape, then validation. A bad shape with existing sources therefore returns `already_setup`.
- With an empty existing list, `duplicate` and `nested` cannot occur; `empty` can (unit test: `{ path: '' }` returns `empty`). Warnings are accepted, so a missing default folder is saved and a sync is started (unit test "accepts an empty or missing default folder").
- `started` is the runner's answer and may be `false` (for example while another run is active or consent is lost); the source is saved anyway and the call still returns `ok: true`.
- Handler is wrapped in `withDb(isResetting, ...)`: during a database delete it **throws** `database_unavailable` (the step then shows the thrown-error text).
- The step: title "Where is your Claude history?", "Step 2 of 2 · Choose your Claude folder", not dismissible, button "Continue" (disabled while busy or when the field is blank), the default as placeholder and prefill, field hint "Prefilled from CLAUDE_CONFIG_DIR if set, otherwise ~/.claude. Choosing Continue starts reading your history now. This may take a few minutes, and you can leave the page while it runs. You can add more sources later in Sources & sync."
- On `ok` **or** `already_setup` the step finishes (`onFinish`); other codes show a message and keep the step open.
- In recovery boot (database failed to open) no `sources:*` handlers are registered (see [Database_Deletion_Implementation.md](Database_Deletion_Implementation.md)).

## 6. Edge cases

- **Duplicate through links**: paths that resolve to the same real folder are duplicates, including a trailing slash, `~` form, a path versus its own `projects`, and symlinks.
- **Nested either way**: adding a parent of an existing source, or a child of it, is `nested`. A root-like folder such as the temp dir that contains an existing source is rejected (e2e).
- **Missing folder saved**: shows "Not found" and "Not available" files; sync skips it without failing the run.
- **A file or non-directory path**: `<file>/projects` gives `ENOTDIR`, so the status is `not_found` (not `no_history`, since the path is not a directory).
- **Existing folder without `projects`**: status `no_history`, shown as "No history yet" with 0 files.
- **Folder with `projects` but no `.jsonl`**: status `no_history`, shown as "No history yet" with 0 files.
- **Unreadable folder**: counted as `not_found`.
- **Status goes stale**: the saved status and count are not refreshed by a sync, a page reload or a folder that comes back online. To refresh, remove and add the source.
- **Source saved before status was recorded**: scanned once on its first `sources:list`, then kept.
- **Remove of an id that already vanished**: treated as success in the UI.
- **Settings write failure on add or remove**: the handler throws; the form shows "The source could not be added. Nothing was changed. Try again." / the dialog shows the remove error. The in-memory state is not changed because settings are re-read on every call.
- **Sources edited during a run**: the runner keeps its start snapshot; see [Sync_Implementation.md](Sync_Implementation.md). Page copy states "A running sync finishes with the sources it started with."
- **Per-source "Last synced" for a skipped folder**: the runner stamps every snapshot source on a done run, including ones whose folder was missing, so the table can show a recent time for a "Not found" source (runner behaviour, see Sync doc).
- **Relative paths** typed into the field resolve against the main process working directory (4.1).
- **Dev override**: with `COGNIVO_HISTORY_DIR` (unpackaged builds only) the runner reads only that folder, regardless of saved sources; the page and validation are unchanged.
- **Same session in two sources**: stored once (e2e "a session present under two sources is stored once"), because import upserts by id.

## 7. Interactions with other features

| Feature | Interaction |
|---|---|
| Consent | `sources:list` and `completeSetup` need `granted` (4.8). The page hides sources and Sync without consent and keeps saved sources. Revoke keeps sources and the flag. A re-grant after `revoked` or `outdated` sets the flag when sources exist and starts nothing. The first-run setup step is step 2 of the consent pop-up and is skipped for policy re-consent. |
| Sync | The runner reads the saved sources through `getSources` (resolved roots) at each start and uses a snapshot. A refusal `no_sources` happens when the list is empty. On a `done` run the runner stamps per-source `lastSyncedAt` and clears the flag when the list is unchanged since start. Start paths: startup, `import:start`, `completeSetup`. Source add and remove never call `runner.start()`. The page's `SyncButton` and start-problem banner use the shared `useImportRun`. All runner internals: [Sync_Implementation.md](Sync_Implementation.md). |
| Retention | A save to a longer period sets the flag when sources exist, so this page shows the prompt (the longer window only applies at the next sync). Files older than the retention cutoff are excluded from import by mtime. Source removal and retention are independent. |
| Database deletion | `settings.json` (sources, flag, per-source and global `lastSyncedAt`) is kept. After the relaunch the startup sync re-imports if consent is granted and sources exist. During a reset `sources:completeSetup` throws `database_unavailable`; `sources:add/remove/list/browse/default` are unguarded and still work (they use settings and the filesystem). |
| Diagnostics | No source path or file name is written by Sources handlers; the runner logs a skipped source by index and code only. |

## 8. IPC contract

All channels call `assertTrusted(event, channel)` first.

| Channel | Input | Returns | Side effects | Consent in main |
|---|---|---|---|---|
| `sources:default` | none | `{ path: string }` | none | no |
| `sources:list` | none | `{ ok: true, sources: SourceInfo[] }` or `{ ok: false, error: 'no_consent' }` | saved status; scans and saves once for a source saved without one | yes |
| `sources:browse` | none | `{ path: string \| null }` | native folder dialog | no |
| `sources:add` | `{ path }` | `{ ok: true, id, path, code }` or `{ ok: false, code: SourceValidationCode \| 'invalid_input' }` | scans the folder, saves the source with its status and file count, sets flag | no |
| `sources:remove` | `{ id }` | `{ ok: true }` or `{ ok: false, code: 'invalid_input' \| 'not_found' }` | removes source, sets flag (not on `not_found`) | no |
| `sources:completeSetup` | `{ path }` | `{ ok: true, started: boolean }` or `{ ok: false, code: SourceValidationCode \| 'invalid_input' \| 'no_consent' \| 'already_setup' }`; throws `database_unavailable` while resetting | scans the folder, saves the only source with its status and file count, clears flag, calls `runner.start()` | yes |
| `import:status` (related) | none | `ImportRunStatus` plus `sourcesChangedSinceSync` | none | no |

`SourceInfo` is `{ id, path, status: 'found' \| 'no_history' \| 'not_found', sessionFiles, lastSyncedAt }`. Types are in `src/shared/contract/sources.ts`; the preload methods take a plain `path` / `id` string and wrap it.

## 9. Not implemented / non-behaviours

- No edit operation for a source: change a path by removing and adding.
- No per-source sync, per-source error status, enable/disable, or rename.
- No data deletion when a source is removed.
- No reordering of sources; the list is in saved order.
- No default prefill in the Add source form (the default is only its placeholder; first-run setup prefills).
- No validation while typing and no `sources:validate` channel.
- No consent check in main on `default`, `browse`, `add`, `remove` (renderer-only hiding).
- No auto-sync on add or remove; the prompt does not start a sync and is not shown on Overview.
- No file watching or detection of a changed or moved folder, and no re-check of a source's status or file count after it is confirmed (no automatic or manual re-check).
- No limit on the number of sources.
- No other providers: the page has a single "Claude" panel and a note that others are planned.
- No path or file content in logs by Sources code; no text sent from main for validation (codes only).
- No `~user` expansion and no environment variable expansion in typed paths other than `CLAUDE_CONFIG_DIR` for the default.
- `CLAUDE_CONFIG_DIR` is not validated or normalised by `sources:default` (validation happens when the field is checked).

## 10. Differences from the spec

[Sources_Spec.md](Sources_Spec.md) intent versus code:

- Spec: "offered automatically". Code: prefilled in first-run setup; in the Add form the default is only the placeholder.
- Spec: Sources features disabled without consent. Code: only the renderer hides the add/remove UI; main gates only `list` and `completeSetup`.
- Spec: "A folder that is already the `projects` folder, or directly contains `.jsonl` files, is accepted." Code matches (`projects_dir`, `jsonl_dir`).
- Spec: a missing folder is flagged and skipped. Code matches (saved as "Not found", skipped by the importer).
- Spec: one check on confirm, three states, the new removal wording and the no-history prompt. Code matches.

## 11. Source map

| Topic | File |
|---|---|
| Normalise, read root, default | `src/main/domains/sources/paths.ts` |
| Validation | `src/main/domains/sources/validate.ts` |
| One-time status and count | `src/main/domains/sources/status.ts` |
| Source IPC handlers | `src/main/domains/sources/operations.ts` |
| Registration, `withDb`, folder dialog | `src/main/ipc/index.ts` |
| Settings fields and parsing | `src/main/domains/settings/settings-store.ts` |
| Resolved roots to the runner | `src/main/app/index.ts` |
| Stamping and flag clear | `src/main/worker/runner.ts` (`stampSources`) |
| Flag from status | `src/main/domains/importer/status.ts` |
| Re-grant flag | `src/main/domains/settings/consent.ts` |
| Longer-retention flag | `src/main/domains/retention/operations.ts` |
| Types and channels | `src/shared/contract/sources.ts`, `src/preload/index.ts` |
| Page, add form, remove dialog | `src/renderer/src/features/settings/sources-sync/SourcesSync.tsx` |
| Field and messages | `.../SourcePathField.tsx`, `.../sourceMessages.ts` |
| First-run step | `src/renderer/src/features/consent/SourceSetupStep.tsx`, `ConsentModal.tsx` |
| Shell wiring | `src/renderer/src/app/Shell.tsx` |
| Product intent | [Sources_Spec.md](Sources_Spec.md) |
| Tests | `tests/unit/sources.test.ts`, `tests/unit/ipc-sources.test.ts`, `tests/unit/settings-store.test.ts`, `src/renderer/src/features/settings/sources-sync/SourcesSync.test.tsx`, `tests/e2e/sources.spec.ts`, `tests/e2e/consent-flow.spec.ts` |

## 12. Rules for changing this feature

1. Adding and removing a source must not start a sync. Only `completeSetup` (and the non-source start paths) may call `runner.start()`, and always through the runner so consent and the snapshot apply.
2. Keep codes in main and text in the renderer. When you add a validation code, update `SourceValidationCode` (contract), `ValidationCode`, `TEXT`, and the tests together.
3. Keep main validating on `add` and `completeSetup`; the renderer does not validate.
4. Keep `parseSources` as the single gate for stored sources, and keep `sourcesChangedSinceSync` strictly boolean.
5. Any new handler that reads history or counts files must check consent in main and return a typed `no_consent`; decide explicitly whether `add`/`remove` should be gated and update this doc and the spec if you change it.
6. Keep the flag semantics: set on add, remove, re-grant and longer retention (when sources exist); cleared only by `completeSetup` and by a done run whose list is unchanged. Changing the clear rule changes the Sync doc too.
7. Removing a source must stay a settings-only change.
8. Keep `canAdd(null)` false (pending and failed validation block Add).
9. Update this document and the tests in section 11 together; run `graphify update .` after code changes.
