# Technical Architecture: Claude Usage Intelligence (Electron)

**Based on:** [Product_Specification_Overview.md](../product/Product_Specification_Overview.md)
**Status:** Draft, big-picture only. Settings design (consent, sources, retention, recovery, diagnostics) added 2026-11-15 and now implemented (Phases 0 to 5). Price overrides were dropped when the local price model was removed.
**Date:** 2026-10-30, updated 2026-11-15
**Settings work:** feature specs are in [../features/](../features/Principles.md).

---

## 1. Summary

The product is a local-first desktop app built with **Electron**. A **main process** (Node.js) watches and imports the Claude Code history saved on the user's machine, stores normalised data in a **local SQLite database**, and runs the analysis. A **renderer** (React + TypeScript) shows the results. The two talk only through a narrow, typed IPC bridge. Nothing leaves the machine unless the user opts in to a named feature.

Design drivers from the product spec:

| Driver                                    | Architectural response                                                                                            |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Works offline, no account                 | All data and logic on device; no backend                                                                          |
| Privacy by default                        | Conversation text not stored by default; renderer sandboxed with no Node access; no network calls unless opted in |
| Honest certainty labels                   | Every computed value carries provenance (measured / derived / inferred) from the analysis layer to the UI         |
| Cross-platform (macOS, Windows, Linux)    | Electron + electron-builder; one codebase                                                                         |
| Fast first result (~60 s for 1 GB)        | Streaming, incremental import with a progress channel                                                             |
| Retention risk (history expires ~30 days) | Background watcher and import on launch so history is captured before deletion                                    |
| Consent is binding                        | Consent enforced in the main process, not only the UI. No consent, no read, no sync, no stored data shown |
| User controls what is kept                | Session-level retention, delete database, and a recovery path that never needs the database to be readable |

---

## 2. Context Diagram

```mermaid
flowchart LR
    CC[Claude Code<br/>local history files] -->|read only| IMP
    subgraph App[Electron app]
        subgraph Main[Main process - Node.js]
            BOOT[Boot state<br/>ok or recovery]
            GATE[Consent gate]
            SET[(settings.json<br/>consent, sources,<br/>retention)]
            IMP[Importer and watcher<br/>reads a list of sources]
            PARSE[Parser and normaliser]
            ANA[Analysis engine<br/>cost, signals, health, limits]
            DB[(Local SQLite)]
            IPC[IPC handlers]
            IMP --> PARSE --> DB
            DB --> ANA --> DB
            BOOT --> IPC
            IPC --> GATE
            GATE <--> DB
            GATE <--> ANA
            IPC <--> SET
            SET --> IMP
        end
        subgraph Renderer[Renderer - React]
            UI[Views and state]
        end
        IPC <-->|contextBridge<br/>typed API| UI
    end
    OPT[Opt-in only:<br/>official limit data<br/>local AI tagging model] -.-> ANA
```

---

## 3. Process Model and Security Boundaries

- **Main process:** the only place with file system, database, and Node access. Owns importing, analysis, settings, and export/delete.
- **Renderer process:** sandboxed (`sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`). It can call only the methods exposed through `contextBridge`. No direct file or network access.
- **Preload script:** exposes a small, typed API (for example `getOverview`, `listSessions`, `setRating`, plus the settings groups `consent`, `sources`, `retention`, `data`, `database`, `diagnostics`, `boot`, `recovery`; the channel list is `IPC_CHANNELS` in `src/shared/ipc-contract.ts`). Inputs are validated in the main process, not trusted from the renderer.
- **Consent gate:** every channel that reads, imports or exposes history-derived data checks consent in the main process first and refuses without it. Gated today: `dashboard:get`, `data:summary`, `sources:list`, `sources:completeSetup` and sync start. Channels for consent, retention, deleting data, diagnostics and boot are not gated, because they expose configuration and counts only.
- **Boot state:** at startup the main process opens the database inside a guard. If it fails to open, fails to migrate, or is newer than the app, only the boot and recovery channels (plus logging) are registered and the renderer shows a recovery screen with an error code. A window always opens.
- **No renderer paths:** the renderer never supplies a path that main reads. Folder choice and "reveal logs" run in main.
- **Content Security Policy:** locked down. No remote scripts or styles.
- **Network:** no outbound calls by default. Each opt-in feature declares its destination in the UI before enabling.

---

## 4. Main Components

| Component                 | Responsibility                                                                                                                      | Notes                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **Importer and watcher**  | Find Claude Code history on disk, import new or changed records, watch for new activity while the app runs                          | Incremental and resumable, so re-imports skip already-stored records. Read-only on Claude Code's files                    |
| **Parser and normaliser** | Turn raw records into internal entities: session, turn, tool event, model, tokens                                                   | The only component that knows Claude Code's file format. Isolates the app from format changes                             |
| **Analysis engine**       | Read cost (Claude Code's own `cost-state`; no local price table), compute token rollups, outcome signals, session health, project grouping, usage windows, prompt insights, skill usage | Pure TypeScript with no I/O, so it is easy to test with fixture data. Every result carries a certainty label and a reason |
| **Store**                 | SQLite access, schema migrations with a newer-version guard, retention sweep, export and delete                                     | Uses `better-sqlite3` in the main process, rebuilt for Electron's Node version. A lifecycle object owns the open handles and the delete-and-relaunch sequence |
| **Settings store**        | Consent state and dates, sources, retention period, last sync time                                                 | One `settings.json` in the user data folder, written atomically. Survives delete database and recovery reset |
| **Sources**               | Folders where history is kept, grouped by provider. Path rules, status, add and remove                                              | Pure rules module shared by main, importer and tests |
| **Retention**             | Delete whole sessions whose last activity is older than the period, and skip importing them                                         | Runs in the worker after every sync and on save. Only the period is stored |
| **Boot and recovery**     | Decide between the app and the recovery screen before any data is touched                                                           | `openDatabaseOrRecover()` returns a recovery code (`cannot_open`, `migration_failed`, `newer_version`). The reset deletes only the database files                                              |
| **Preferences**           | Plan type, budget, health thresholds, time zone                                                                                     | Not part of the Settings spec. Placement is an open question (see section 9)                                               |
| **IPC layer**             | Request and response calls, plus event channels for import progress and live updates                                                | Typed on both sides from one shared contract module. Each channel is classified gated or ungated, and a test enforces it  |
| **Renderer UI**           | Built: Overview, the Setup and control pages (Data and privacy, Sources and sync, Diagnostics), consent pop-up with first-time source setup, recovery screen. Planned: project and session views, usage and limits, prompt insights, skills | React and TypeScript. Keyboard and screen-reader support is a requirement (WCAG 2.1 AA)                                   |

---

## 5. Data Flow

0. **Boot:** the main process opens the database inside a guard. A failure produces a recovery state with an error code and the renderer shows the recovery screen. Otherwise the normal app loads.
1. **First run (F1):** a non-dismissible consent pop-up explains what is read and stored and asks for consent. A first-time user then confirms a source (the default is prefilled), and a sync starts. A returning user, or one whose consent policy changed, skips source setup. Opening any page other than Settings without consent shows the same pop-up.
2. **Import:** the importer streams files from every source, the parser normalises them, and the store writes them in batches. Files older than the retention cutoff are not read.
3. **Analysis:** after each batch, the analysis engine updates derived tables (per-session cost, signal counts, health group, daily aggregates). Heavy work runs in a **worker thread** so the UI stays responsive.
4. **Live updates:** the watcher detects new activity while the app is open and repeats steps 2 and 3 for the changed files only. Renderer receives a change event and refreshes the affected views.
5. **Query:** the renderer asks for a view (for example, "overview for last 30 days"). The main process checks consent, then returns precomputed data plus certainty labels. The renderer never computes money or health values itself.
6. **Retention:** after every import, and immediately when the user saves a new period, the worker deletes sessions whose last activity is older than the cutoff. Lengthening the period resets the import checkpoints so that sessions inside the new period are re-imported once.
7. **Cost:** there is no local price model. Cost is what Claude Code records in `cost-state`, so nothing needs recomputing when prices change.
8. **Delete database:** a running sync is stopped, both database handles are closed, the database files are removed, and the app relaunches. Settings are kept, so the startup sync rebuilds data within the retention period. If deletion fails, handles stay closed and the app must be restarted.

---

## 6. Key Technical Decisions (Summary)

| Area              | Choice                                      | Why                                                                   | Main alternative considered                                     |
| ----------------- | ------------------------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------------- |
| Desktop shell     | Electron                                    | Matches the requirement; one codebase for three OSes; large ecosystem | Tauri (smaller, but Rust-heavy and less familiar for this team) |
| UI                | React + TypeScript + Vite                   | Common, well-supported, works well with Electron's Vite templates     | Vue or Svelte (fine, but no strong reason to switch)            |
| Storage           | Local SQLite                                | Single file, fast aggregate queries, no server                        | JSON files (simpler, but weak for large history and queries)    |
| Charts            | A charting library chosen in the UI phase   | Keeps this document independent of UI detail                          | Hand-built SVG                                                  |
| Analysis location | Main process (worker thread for heavy jobs) | Keeps renderer sandboxed; no duplicate logic                          | Renderer-side computation (breaks the sandbox model)            |
| Packaging         | electron-builder                            | Produces signed installers for all three OSes                         | Electron Forge (also viable)                                    |
| User configuration | `settings.json`, not the database           | Must survive delete database and be readable when the database is broken | A settings table in SQLite |
| Consent enforcement | Main-process gate plus boot state           | Privacy is enforced where the data is; recovery cannot reach data handlers | Renderer-only gating, a separate recovery window |
| Retention         | Whole sessions by last activity, period stored, cutoff derived | One source of truth; heavy deletes stay in the worker | A stored cutoff timestamp, sweep on the main thread |
| Sources           | A list of roots, status reported by each run | No schema change; extends to other providers with a resolver          | A sources table with a foreign key |

---

## 7. Cross-Cutting Concerns

- **Certainty and provenance:** every metric is tagged `measured`, `derived`, `inferred`, `estimate`, `official`, or `activity only`, and the analysis engine attaches the rule used. This is enforced in the data contract, not left to UI copy.
- **No data ≠ zero:** the store distinguishes "not available" from "0". A session with no recorded cost is shown as activity only, never priced by guesswork.
- **Withhold when thin:** the analysis engine has minimum sample thresholds for insights and forecasts. Below them it returns "not enough data" with the reason.
- **Reversible external changes (F9):** any change to Claude Code's settings goes through one module that shows the exact diff, needs confirmation, writes a backup, and supports undo.
- **Crash handling:** an uncaught exception is logged, the runner is shut down (about 1 second at most), both database handles are closed and the app exits with code 1. A failed file import logs an error code and a redacted message, never a path.
- **Dev databases (pre-release):** the baseline migration `0000_init.sql` is edited in place and no `0001` is added before release, so old local databases must be deleted by hand (the recovery screen does not detect them). Numbered migrations start at release.
- **Consent and destructive actions:** no consent means no read, no sync, and no stored data shown. Revoking never deletes. Every destructive action (shorter retention, delete database, recovery reset) names what is deleted, what is kept and whether the app relaunches, and main re-checks the typed confirmation word. Claude Code's own files are never modified or deleted by any Settings action.
- **Recovery:** a database that cannot be opened, migrated or is newer than the app produces an error code only (never raw text or paths). The reset deletes only the database files and keeps settings and logs.
- **Error handling:** import failures are per file. One corrupt record never blocks the rest. Errors surface in the UI with a plain-language message.
- **Testing:** unit tests for the analysis engine on fixture histories; parser tests against sample files from each supported Claude Code version; end-to-end smoke tests on the packaged app for each OS.
- **Performance budget:** first result for up to 1 GB of history in about 60 seconds, on a typical laptop. Verified with a benchmark fixture before release.

---

## 8. Packaging, Build, and Updates

- **Development:** a single command starts the app in dev mode (Vite for the renderer, Electron for the main process). This matches the spec's "started by a single command" for the first release.
- **Distribution:** signed installers from electron-builder for macOS, Windows, and Linux. Code signing and notarisation are needed before public release.
- **Updates:** deferred. Auto-update is not required for the first release. Add it once distribution is settled.
- **Electron version:** pin to a current stable major, and upgrade on a set schedule so security fixes land promptly.

---

## 9. Risks and Open Questions

| Item                                                                | Risk                                                                                         | Interim approach                                                                               |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Claude Code history file format                                     | Format may change between versions                                                           | Parser isolated behind one module; fixtures per version; no version gate, drift detected from the data (`partial` status) and untested versions logged|
| Reliable detection of interruptions, rework, compaction, rejections | Signal accuracy                                                                              | Report as "unavailable", never zero (spec §10)                                                 |
| Official limit numbers (F9)                                         | Mechanism to read them from Claude Code is not yet confirmed; may differ by version and plan | Keep F9 behind a feature flag; fall back to activity-only mode                                 |
| Local AI tagging (F13)                                              | Needs a local model; the Claude Code option is not available yet (spec §5, F13)              | Ship without it; design the tagging interface so a local model can plug in later               |
| Electron size and memory footprint                                  | Larger than a native app                                                                     | Accept for v1; revisit if needed                                                               |
| Native module packaging (`better-sqlite3`)                          | Build breaks across Electron upgrades                                                        | Rebuild step in CI for each OS; pin Electron version                                           |
| Retention window (~30 days)                                         | Data loss if the app is not opened                                                           | Import on launch and background watch while running; tell users when a gap is likely           |
| User retention deletes data Claude Code may already have removed   | A deleted session may not be recoverable from Claude's files                                 | Typed confirmation with a session count, and a permanent-deletion warning in the UI (spec 6.6)  |
| Lengthening retention re-reads all history once                     | Slow on very large histories                                                                 | Resumable and cancellable. Optimise later (AD-5)                                            |
| Preferences (plan type, thresholds, time zone) and official limit numbers | Removed from the prototype navigation, so their home is undecided                     | Open question for the product owner before any related code changes                            |
| `app.relaunch()` is unreliable in dev builds                        | Delete database and reset cannot be fully exercised in `npm run dev`                         | Inject the relaunch function; tests assert the call; dev shows a restart notice                |

---

## 10. Out of Scope for This Document

- Screen-by-screen design and layout (covered by the UI work)
- Exact database schema and API signatures (the current ones are in [Database.md](Database.md) and `src/shared/ipc-contract.ts`)
- Team or cloud features (later phase)
- Detailed threat model (to be written before public release)

---

## 11. Next Steps

1. Confirm the Electron and UI stack choices above.
2. Check the Claude Code history format on a real machine and record the fields the parser needs.
3. Write the database schema and IPC contract.
4. Build a spike: import one project's history, compute cost per session, show it in a window. Measure import speed against the 60-second target.
5. The Settings features are specified in [../features/](../features/Principles.md) and built.
