# Sources: specification

Intent: what Sources should do. Principles: [Principles.md](Principles.md). What the code does today: [Sources_Implementation.md](Sources_Implementation.md), which wins where the two differ.

## 1. Concept

A **source** is a folder where history is kept. All sources are for **Claude** today. The UI states that sources are for Claude and that support for other AI providers is planned. Sources are grouped under the provider name.

## 2. Behaviour

- A user can have **multiple sources**, for example when history is stored in more than one location.
- **Default source:** offered automatically. It is the folder named by the `CLAUDE_CONFIG_DIR` environment variable if set, otherwise `~/.claude`.
- The user enters the **`.claude` folder**. The app looks in its `projects` subfolder and shows the resolved location. A folder that is already the `projects` folder, or that directly contains `.jsonl` history files, is accepted as well.
- **Two ways to add:** type or paste a path, or browse and pick a folder. The path field's placeholder text shows the default path (see Default source above); no further guidance is needed, as the app is built for developers.
- Paths are normalised (for example `~` is expanded). Duplicates and nested folders (one source inside another) are rejected with a clear message.
- **Validation runs once, when the user confirms** (`Next` in setup, the add action in Sources & sync). It does not run while typing, so there is no debounce or "checking" state. The resulting status is recorded at that point and is not re-checked automatically or by a manual re-check action.
- **Folders that are missing or unreadable are allowed** but flagged, because drives may be offline. In the setup step the default counts as valid even when empty, with a "No history found here yet" warning, and the user can continue.
- Each source shows one of three states, with its own wording:
  - **Not found:** the folder does not exist or is unreadable.
  - **No history yet:** the folder exists but contains no `.jsonl` history files.
  - **Found:** history files exist, with the number of session files.
  Each source also shows last synced.
- **Removing a source keeps its data.** The confirmation says: "Removing this source does not delete its stored data. Sessions already imported stay in Cognivo until you delete them or retention removes them." A session found under two sources is stored once.
- Adding or removing a source never starts a sync. A running sync finishes with the sources it started with. Sources & sync then shows "Sync now to read your history. Last synced <age>." with a `Sync now` button, unless no source has any session files (see below). See [Sync_Spec.md](Sync_Spec.md).
- **When no source has any history yet**, the "Sync now to read your history" prompt is replaced by "No history found yet. Use Claude, then sync." The `Sync now` button stays available.
- There is no edit operation. To change a path, remove the source and add the new one. Editing a source in place is a possible later feature.
- Only `.jsonl` history files under a source's `projects` folder are read.
- Sources are required in order to sync; with none, the app has nothing to import. First-time setup always starts with the default prefilled.
- First-time setup is the second step of the consent pop-up. See [Consent_Spec.md](Consent_Spec.md).

## 3. Edge cases and rules to preserve

1. A missing source never blocks the app. It is flagged and skipped.
2. A file that Claude has removed from its folder is never read again and is not an error. Its stored data stays until Cognivo's retention removes it.

## 4. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| Sources changing (add, remove, edit) never starts a sync and shows a "Sync now" prompt. | Met | `ipc-sources.test.ts` "adds, flags changed, never starts a sync", "remove deletes the setting, flags changed, never starts a sync"; `SourcesSync.test.tsx` add, remove and Sync now prompt; `import-runner.test.ts` "uses the snapshot taken at start"; `sources.spec.ts` tests 1 and 2. Code: `domains/sources/operations.ts:addSource/Remove` (`setSourcesChangedSinceSync`). |
| A file that Claude has removed from its folder is never read again. Its stored data stays until Cognivo's retention removes it. | Met (by composition) | `importer.test.ts` "keeps rows and data of a file that vanished from disk", "keeps source_files rows and data for files that vanished" (filesSeen 0, filesFailed 0, counts unchanged), "lengthening re-imports only files still on disk; vanished data is never re-read"; `retention.test.ts` "removes main and subagent file rows together", "deleting file rows alone never deletes sessions"; `retention.spec.ts` ("sess-gone" removed, not re-imported). No single test shows a vanished file's session later expiring by retention; the two halves are tested separately. Code: `importer/import.ts` (walks disk only), `store/retention.ts:applyRetention`. |
| Multiple sources can be added by typing or browsing, with the default prefilled, duplicates and nested folders rejected, and missing folders flagged. | **Partial** | Typing, default, duplicate, nested and missing are covered by `sources.test.ts`, `ipc-sources.test.ts`, `SourcesSync.test.tsx` (rejection messages after Add; "Browse fills the field from the picker"), `sources.spec.ts` test 1 and `consent-flow.spec.ts` (default prefilled). The native Browse dialog (`ipc/index.ts` `showFolderDialog`, `dialog.showOpenDialog`) is manual only; tests stub the picker. |
| Validation runs once on confirm (not while typing), and each source shows one of three states: not found, no history yet, found. | Met | `SourcesSync.test.tsx` "shows the message only after Add is chosen", "checks nothing while typing", list of three states; `SourceSetup.test.tsx` "checks nothing until Continue"; `ipc-sources.test.ts` "returns the status recorded at confirm and does not scan again", add and completeSetup record status; `sources.test.ts` `sourceStatus`; `sources.spec.ts` test 1. Code: `sources/status.ts:sourceStatus`, `domains/sources/operations.ts`. |
| With no history in any source, the sync prompt reads "No history found yet. Use Claude, then sync." | Met | `SourcesSync.test.tsx` "says no history was found when no source has session files". Code: `SourcesSync.tsx` (`noHistory`). |
| The removal confirmation uses the wording in section 2. | Met | `SourcesSync.test.tsx` "asks first with the exact wording"; `sources.spec.ts` removal test. Code: `SourcesSync.tsx` remove dialog. |
| Removing a source keeps its data. | Met | `sources.spec.ts` "removing a source keeps its imported data and starts no sync"; `SourcesSync.test.tsx` "asks first with the exact wording"; `ipc-sources.test.ts` remove. Code: `domains/sources/operations.ts:removeSource` (setting only). |

### Findings (not fixed)

- `sources:add`, `sources:remove`, `sources:browse` and `sources:default` have no main-process consent check; gating exists only in the renderer. `sources:add` reads the filesystem to scan the new source. [Consent_Spec.md](Consent_Spec.md) says Sources features are disabled without consent.

### Manual checks

- Native Browse folder dialog (`dialog.showOpenDialog`).
