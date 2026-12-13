# Sessions: implementation plan

Intent: how to deliver [Sessions_Spec.md](Sessions_Spec.md) in phases. The spec wins on behaviour. This plan wins on order and structure until a `Sessions_Implementation.md` exists.

Status: **Draft**, 2026-11-23. Revised 2026-11-23 for Phase 2 (D11–D14, Phase 2 split into 2a and 2b). Revised 2026-11-25 for Phase 3 (D15: names can be added in Labels; no merge) and Phase 4 (D16–D20). Revised 2026-12-03 for the Calls view and cost attribution (D21–D24, Phase 5 split into 5a and 5b). Revised 2026-12-04: Phase 5 split into 5a–5d to match `Sessions_Phase5_Plan.md` (D25–D28). Revised 2026-12-07 for 5b (D29–D32), 5c (D33) and 5d (D34).

## 1. Decisions made for this plan

| # | Decision | Effect on the spec |
|---|---|---|
| D1 | A session's default project is resolved **by name** (last segment of `cwd`) when the session is first imported. Renaming a project changes only the sessions already in it. A later session from the same folder finds or recreates a project with the folder's name. | Matches spec §5. There is no folder-to-project mapping table (folder rules are deferred, §9). |
| D2 | **No consent policy version bump.** The app has not been released, so only the consent text, stored-data summary and deletion wording are updated. | Departs from the original spec §3.4 ("policy version is bumped"). The spec now says no bump. |
| D3 | Order: list → user data → labels → full summary → turn list → smoothness. | Display before evaluation. |
| D4 | Text-derived integers (§8) are computed in a separate **session facts pass** that re-reads the session's whole file(s) whenever a session changes. They are not computed inside the incremental importer. | Import resumes from `bytes_read`, so it cannot see the earlier edits that same-region churn needs. |
| D5 | Existing local databases are **not migrated in place** for new imported columns. After a migration, use Delete database, then Sync now. | Acceptable before release. Revisit before shipping. |
| D6 | Before release there is **one migration file**. Schema changes edit `schema.ts` and rerun `npm run db:generate`, which regenerates `0000_init.sql`; no new migration file is added. | Combined with D5. |
| D7 | The list's date range is **typed From/To dates** (by session start, both optional, whole local days), not Overview's presets. | Departs from spec §6.1 ("same presets as Overview"); the spec is updated. |
| D8 | The detail has a persistent label panel beside **Overview** and **Turns** tabs. One **Update** (with **Discard**) saves all fields atomically and creates missing names. Edited fields are highlighted without listing changes. Leaving with unsaved edits is blocked (Keep editing or Discard and leave). | Spec §7 updated. Prototype: `prototype/session_detail_a_rail.html`. |
| D9 | The **Skills** table (tokens, cost including subagents) is built in Phase 4. Phase 2 ships the **Models** table and lines added and removed. | Skills needs the Skill tool name and subagent runs, which arrive in Phase 4. |
| D10 | Inline rename from the session detail is dropped. Names are renamed only in Settings → Labels. | Spec §5.1 updated. |
| D11 | **No built-in task types and no seed.** Task types start empty and are created by typing, like tags, and are pruned when unused like every other name. | Spec §4 and §5 updated. Removes the seed step, the built-in flag and the prune exception. |
| D12 | **Default labels come from a post-import pass.** `ensureDefaultLabels(db)` runs in the worker after `importHistory`, not per batch. Each session without a `session_labels` row gets the project named by `projectName(cwd)`. Existing rows are never touched. | `cwd` can still be NULL in a file's first batch. After a full import, a NULL `cwd` really is unknown. |
| D13 | `sessions:update` writes on **main's write connection** in one short transaction (WAL, `busy_timeout`). It does not stop the sync runner. A busy timeout returns `busy` and the edits stay in the rail. | A label update touches a few rows and should not cancel a sync. Retention stops the runner because it deletes in bulk. |
| D14 | **Window close and ⌘Q are guarded through main.** The renderer reports its dirty state (`app:set-unsaved`). Main's window `close` and `before-quit` cancel and send `app:leave-requested`. The renderer shows the leave dialog, and confirming sends `app:leave-confirmed`. | The quit handler ends with `app.exit`, which skips `beforeunload`, and a renderer `beforeunload` cancels a close silently in Electron. |
| D15 | **Names can be added in Labels and are kept while unused.** Each name table (`projects`, `tasks`, `tags`, `task_types`) gets a `kept` flag (0/1, default 0), set to 1 only by Labels → Add. `pruneUnusedLabels` skips rows with `kept = 1`. Rename keeps the flag. A name that already exists (NOCASE) cannot be added. | Spec §4 and §5.1 updated. Merge is dropped: renaming into an existing name is refused (spec §5.1). |
| D16 | **Each response has one skill.** Main thread: its own attribution. Subagent: the skill of the response whose Agent call started the run, followed up through nested runs. Only if that chain has none, the response's own attribution, else "No skill". | Spec §7.1 updated. Skill rows always add up to the session. |
| D17 | A called skill with no attributed responses gets a row with its calls and "No responses attributed". Nothing is inferred from the call. A called `plugin:name` joins an attributed `name` when the match is unambiguous. | Spec §7.1 updated. |
| D18 | `subagent_runs` also stores `tool_use_id`. `compactions` also stores its trigger and the tokens before and after. | Data model updated. |
| D19 | Overview also shows thinking tokens, rejected tool calls, API time, effort, Claude Code version and entrypoint. Web search and fetch counts are left out. | Spec §7.1 updated. |
| D20 | Subagents are a table with one row per run: the first 5, then "Show all". Descriptions come from `sessions:subagent-descriptions`, read from a configured source on demand. | Spec §7.1 updated. |
| D21 | The Turns tab gets a **Turns \| Calls** switch. Turns stays the default. **Calls** is a flat list of tool calls, filterable by error, tool, subagent and rejection, and sortable by cost. It is built from stored data (`tool_events` joined to `api_messages`), so it works when the source file is missing. | New spec §7.4. A turn list alone hides which call failed until the turn is opened. |
| D22 | **A tool call's cost is the cost of the response that made it**, labelled "response cost". When a response made several calls, each shows the same figure marked "shared by n calls". Figures are never summed across calls. | New spec §7.5. A response cannot be split between parallel calls, and it includes the model's text and thinking. |
| D23 | The **Tools table** puts each response in exactly one row: a single tool, "Several tools", or "No tool call". Rows add up to the session cost, subagents included. | Spec §7.1 and §7.5. Same rule as Skills (D16). |
| D24 | **Spent on errors** is the cost of responses that made an errored call, each counted once. Phase 5 ships this direct figure. Phase 6 adds the retry responses of failed-again chains. It is a slice of cost already counted, not an extra amount. **Context added per call** is deferred until checked on real sessions. | Spec §7.5, §8.4 and §9. Replaces the turn-level waste share. |
| D25 | A call or response is tied to a turn **on read, by timestamp**: the latest turn with `prompted_at` at or before its time. A subagent's calls and responses use the turn of the root Agent call that started the run. No schema change and no resync. | `turn-assignment.ts`. Matches the compaction rule in `importer/import.ts`. |
| D26 | The transcript cache is held in memory in main. | Text is never stored (§3.1); a re-read after a restart is cheap. |
| D27 | Find in a session runs in main and returns the matching turn ids. | The renderer never holds all message text. |
| D28 | A call's outcome and cost always come from stored `tool_events`, even in the transcript view. | The Calls view and the transcript view agree. |
| D29 | **The transcript classifier lives with the parser** (`importer/parser/classify.ts`), not in `analysis-engine`. | The parser is the only module that knows the file format; `analysis-engine` imports only from `shared/`. Phase 6 imports it from the parser. Task notifications stay inside the current turn (or Session start) and never start one. |
| D30 | **The file decides the turn list; the database supplies the figures.** A turn written after the last sync has `figures: null`; a call not yet in `tool_events` takes its outcome from the file and its cost is "not available" (`not_synced`). | The transcript view still works between a write and the next sync, and never invents a figure. |
| D31 | **When the file is missing, return a reason only** (`file_missing`, `outside_sources`, `unreadable`) and no rows. | The renderer falls back to `sessions:turn-figures`, so nothing is duplicated. |
| D32 | **A record starts a turn exactly when the importer stored it as one** (`isTypedPrompt`: human origin, string content, not meta, a uuid, plus a timestamp), whatever kind it is shown as. A skill or custom slash command (`/graphify`, `/doc-coauthoring`) is written with `origin.kind: 'human'` and a `<command-message>`/`<command-name>` body, so it starts a turn and is shown as a `slash` entry with the preview `/graphify args`; a built-in command such as `/model` has no origin and does not. Task notifications (`origin.kind: 'task-notification'`) and injected context never pass the rule. | A survey of real `~/.claude/projects` history found human-origin slash commands. Deciding turns by display kind left the file with fewer turns than the database, so stored turns joined to `figures: null`. The importer is unchanged; the reader follows it, so turn ids always equal `turns.turn_id`. |
| D33 | **The turn list's filters run in main, with one shared predicate.** `transcript:turns` takes optional `filters` (`TurnFilters`), filters the in-memory summaries with `matchesTurn` from `src/shared/turn-filter.ts`, then pages; the result adds `matched` (after filters) and `toolCounts` (whole session, for the tool picker). Without the file the renderer filters the `sessions:turn-figures` rows with the same predicate (`kinds: null`). | Paging then filtering in the renderer would make "Showing N of M" cover only the loaded pages and make Load more page through turns that do not match. Filtering in main keeps the count exact for the whole session, and one predicate keeps the two modes from drifting apart. |
| D34 | **Find only searches the turns that pass the active turn filters.** `transcript:find` takes optional `filters` (the same `TurnFilters`, validated like `transcript:turns`) and each match carries `index`, the turn's position in the filtered list `transcript:turns` pages over. The renderer pages to that index before opening the turn. | Stepping through matches in turns the list is hiding would open rows the filters exclude. Returning the position lets the list load exactly as far as needed, with no second search in the renderer. |

## 2. Architecture changes

### 2.1 Data model (Drizzle `schema.ts` → generated migrations)

Add a third data kind, **User**, to the header comment in `schema.ts`. User tables reference `sessions` with `ON DELETE CASCADE`, so retention and Delete database remove them without new code. Import upserts `sessions` and never deletes it, so a sync cannot touch user rows.

Relationships. Columns marked `NEW Pn` are added in phase *n*; tables whose columns are all marked are new. Existing tables show only the columns that matter here. All links to `sessions` are `ON DELETE CASCADE`, except `session_labels → projects`, which is `RESTRICT`.

```mermaid
erDiagram
    sessions ||--o| session_labels : "user data"
    sessions ||--o| session_metrics : "derived"
    sessions ||--o{ session_signals : "derived"
    sessions ||--o{ turns : "imported"
    sessions ||--o{ tool_events : "imported"
    sessions ||--o{ subagent_runs : "imported"
    sessions ||--o{ compactions : "imported"
    sessions ||--o{ session_tags : ""
    sessions ||--o{ session_task_types : ""
    projects ||--o{ session_labels : "RESTRICT"
    tasks |o--o{ session_labels : ""
    tags ||--o{ session_tags : ""
    task_types ||--o{ session_task_types : ""
    turns |o--o{ compactions : "within turn"

    sessions {
        text session_id PK
        text cwd "folder name gives the default project"
        text title "ai-title (imported)"
        text git_branch "existing, single"
    }
    session_labels {
        text session_id PK,FK "NEW P2"
        text title_override "NEW P2, wins over title"
        int project_id FK "NEW P2, NOT NULL"
        int task_id FK "NEW P2, nullable"
        int rating "NEW P2, 1-5 or NULL"
        text rating_note "NEW P2"
        text updated_at "NEW P2"
    }
    projects {
        int project_id PK "NEW P2"
        text name UK "NEW P2, NOCASE"
    }
    tasks {
        int task_id PK "NEW P2"
        text name UK "NEW P2, NOCASE"
    }
    tags {
        int tag_id PK "NEW P2"
        text name UK "NEW P2, NOCASE"
    }
    task_types {
        int task_type_id PK "NEW P2"
        text name UK "NEW P2, NOCASE"
    }
    session_tags {
        text session_id PK,FK "NEW P2"
        int tag_id PK,FK "NEW P2"
    }
    session_task_types {
        text session_id PK,FK "NEW P2"
        int task_type_id PK,FK "NEW P2"
    }
    turns {
        text turn_id PK
        text git_branch "NEW P4"
    }
    tool_events {
        text tool_use_id PK
        text tool_name
        text skill_name "NEW P4, name only"
    }
    subagent_runs {
        text agent_id PK "NEW P4"
        text session_id FK "NEW P4"
        text agent_type "NEW P4"
        text tool_use_id "NEW P4, the call that started it"
    }
    compactions {
        text compaction_id PK "NEW P4, record uuid"
        text session_id FK "NEW P4"
        text agent_id "NEW P4"
        text turn_id FK "NEW P4"
        text occurred_at "NEW P4"
        text trigger "NEW P4"
        int pre_tokens "NEW P4"
        int post_tokens "NEW P4"
    }
    session_metrics {
        text session_id PK,FK
        int total_cache_read_tokens "NEW P1, cached"
        int total_cache_creation_tokens "NEW P1, cached"
        int cost_micro_usd "NEW P1, cached"
        int error_count "existing, filled in P1"
        text health_group "existing, filled in P6"
        text last_verification "NEW P6"
    }
    session_signals {
        text session_id PK,FK "NEW P6"
        text signal PK "NEW P6"
        real value "NEW P6"
        text level "NEW P6, none, mixed or rough"
        text reason "NEW P6, the why"
    }
```

| Table | Kind | Columns (summary) | Phase |
|---|---|---|---|
| `projects` | User | `project_id` PK, `name` UNIQUE (NOCASE) | 2 |
| `session_labels` | User | `session_id` PK→sessions CASCADE, `title_override`, `project_id` NOT NULL→projects RESTRICT, `task_id`→tasks NULL, `rating` CHECK 1–5 NULL, `rating_note`, `updated_at` | 2 |
| `tasks`, `tags`, `task_types` | User | id PK, `name` UNIQUE (NOCASE). No seed (D11). | 2 |
| `projects`, `tasks`, `tags`, `task_types` (+col) | User | `kept` INTEGER NOT NULL DEFAULT 0: 1 when added in Labels (D15), so pruning skips it | 3 |
| `session_tags`, `session_task_types` | User | (`session_id`, label id) PK, both FKs CASCADE | 2 |
| `session_metrics` (+cols) | Derived | `total_cache_read_tokens`, `total_cache_creation_tokens`, `cost_micro_usd`, `cost_subagent_micro_usd`, `cost_reason`, `uncosted_message_count`, `turn_count` (cached for sort and paging). The existing `error_count` holds errored tool calls. Total tokens is the sum of the four token columns, computed in the list query. | 1 |
| `turns.git_branch` | Imported | branch on the prompt record → all branches and main branch | 4 |
| `tool_events.skill_name` | Imported | Skill tool `input.skill` (the name only) | 4 |
| `subagent_runs` | Imported | `agent_id` PK, `session_id`→CASCADE, `agent_type`, `tool_use_id`. The description is read from `.meta.json` on demand and not stored. | 4 |
| `compactions` | Imported | `compaction_id` PK, `session_id`, `agent_id`, `turn_id`, `occurred_at`, `trigger`, `pre_tokens`, `post_tokens` | 4 |
| `session_signals` | Derived | (`session_id`, `signal`) PK, `value`, `level` (none/mixed/rough), `scored`, `reason`. One row per signal, which keeps the "why" generic. | 6 |
| `session_metrics` (+cols) | Derived | `health_group`/`health_reason` (existing), `ended_on_error`, `last_verification`, `committed`, efficiency figures, `max_context_pressure` | 6 |

Rules:
- **Pruning unused names.** `pruneUnusedLabels(db)` deletes projects, tasks, tags and task types that no session uses, except rows with `kept = 1` (added in Labels, D15). It delegates to `pruneUnusedNames` in `store/repositories/labels.ts` (finding 4), which retention calls directly. It runs in the same transaction as every label mutation, after retention, and after import.
- **Default project on import.** After each import, `INSERT OR IGNORE` a `session_labels` row with the project found or created by the folder name (D1, D12). A later sync never updates an existing row.
- **Not available.** NULL plus a reason column, never 0. Sort NULLs last (spec §11.3).
- **No new columns for call and tool costs.** The Calls view, the Tools table and Spent on errors are computed on read from `tool_events` (outcome, tool name, `message_id`), `api_messages` (cost, time) and `subagent_runs`, like the Skills table (Phase 4). `tool_events_message_id_idx` already covers the join. If a call's own time is not stored, the response's time is used.

### 2.2 Backend (main process)

| Module | Responsibility | Phase |
|---|---|---|
| `src/main/domains/sessions/queries.ts` | List (filter, sort, search, page 10), card and detail summary SQL | 1 |
| `src/main/domains/sessions/labels.ts` | Update a session's fields in one transaction (creates missing names, rejects an empty project), bulk edit, rename, merge, delete, prune. Each runs in one transaction (§11.7). | 2–3 |
| `src/main/domains/sessions/operations.ts`, `domains/sessions/label-operations.ts` | Validated IPC handlers behind the consent guard (`ipc/guard.ts`) | 1–3 |
| `src/analysis-engine/session-metrics.ts` | Extended to fill the cached card figures. Also runs after repricing. | 1 |
| `src/main/domains/importer/parser` + `import.ts` | New imported fields (Phase 4). Parser types must still be unable to carry text. | 4 |
| `src/main/domains/transcript/` | On-demand `.jsonl` reader: classify entries (§7.2), group into turns, merge each tool call with its result, attach subagent files. Holds text in memory only, with no logging of content. | 5 |
| `src/main/domains/sessions/calls.ts` | Session facts loader and the Calls page: one row per tool call, joined to its response (time, cost, "shared by n") and to subagent runs. Filters Errors, Tool, Subagents, Rejected. Sort by time or response cost, NULL last (D21, D22). | 5a |
| `src/analysis-engine/turn-assignment.ts` | Pure: the turn of each response and call, by timestamp (D25). | 5a |
| `src/main/domains/sessions/turns.ts` | Per-turn stored figures (fallback rows for the Turns tab). | 5a |
| `src/main/domains/sessions/summary.ts` (extended) | Tools table with one row per response (D23), Spent on errors (D24), errored tool names and their response cost per turn | 5a, 6 |
| `src/main/worker/` session facts pass | Re-reads touched sessions, feeds the detectors, stores integers only (D4) | 6 |
| `src/analysis-engine/signals/` | Pure detectors: `correction.ts` (interface: text → boolean), `commands.ts` (verification and commit patterns), `edit-regions.ts`, `retries.ts`, `thresholds.ts`, `label.ts` | 6 |
| `src/shared/model-id.ts` (or the pricing module) | Context-window size per model. Unknown size → "not available". | 6 |

### 2.3 Shared contract

Types live in `src/shared/contract/sessions.ts` (there is no `sessions-contract.ts`); channels are in `IPC_CHANNELS`:
`SessionListQuery`, `SessionListPage`, `SessionCard`, `SessionDetail`, `LabelPatch`, `BulkEdit`, `LabelSummary`, `TurnPage`, `TurnContent`, `CallPage`, `CallRow`, `ToolCostRow`. Figures use one wrapper, `Figure<T>` = `{ value: T | null; label: CertaintyLabel; reason?: string }`, so the UI handles "not available" in one place.

### 2.4 Frontend

- **Routing:** add `'sessions'` to `Route` and `NAV_GROUPS` ("See" group). The detail page is a sub-view inside the Sessions page, held in a `useSessionsState` store at Shell level. That store keeps list filters, sort, page and search, plus the turn filters, the call filters, the Turns | Calls switch and the selected detail tab, so Back and moving between sessions keep them (spec §1, §7.2).
- **Feature folders:** `features/sessions/` (List, Card, Filters, Detail, LabelFields, Summary, TurnList, TurnRow, ExpandedTurn, CallList, CallRow) and `features/settings/labels/`.
- **New reusable components** (`components/ui`, following the `frontend-design` skill):

| Component | Used by |
|---|---|
| `Combobox` (single choice, autocomplete, "create …") | Project, Task |
| `TokenInput` (multiple choice, autocomplete, create) | Tags, Task types |
| `RatingButtons` (1–5 numbered, clearable, "Not rated") | Detail, rating filter |
| `Pagination` | List |
| `FilterBar` + filter chips | List, turn filters |
| `SelectionBar` (selected count + actions) | Bulk edit |
| `VirtualList` (hand-rolled; no new dependency unless it proves too slow) | Turn list |
| `InlineEditText` | Label rename in Settings → Labels |
| `Tabs` | Detail (Overview, Turns) |
| `useUnsavedGuard` + leave dialog (Keep editing, Discard and leave) | Detail: Back, sidebar, session change, window close |

- **Reuse:** `Figure`, `CertaintyMark`, `NotAvailableYet`, `ConfirmDialog`, `DateRangePicker` + `app/ranges.ts` presets, `Chip`, `EmptyState`, `Panel`, `StatRow`, `BarList`.

### 2.5 Reference projects to study first (MIT; adapt the ideas, don't copy code)

The entry classifier and tool-row merging come from omnilogue (`messageKinds.ts`, `ToolRow.tsx`, `toolOutcome.ts`). Retry linking, context window size and subagent discovery come from agent-beacon (spec §10). Before starting Phase 4, check that streamed responses are counted once per message ID and request ID. The Calls view takes its error and content filters from omnilogue `messageDisplayFilter.ts`, and its dash for a value that was not recorded, never 0, from `InlineTokenUsage.tsx`.

## 3. Phases

Legend: ⚡ quick win (existing data and patterns, low risk) · 🔧 moderate · 🧩 complex (new algorithms or new pipelines)

### Phase 1: Sessions list (read-only) ⚡

- **Scope:** sidebar item; list of existing sessions, 10 per page, newest first; cards built from data already stored. Cards are not clickable until the detail page exists (Phase 2).
- **Tasks:**
  1. Route, nav item, `useSessionsState` store at Shell level (in memory; survives leaving the page).
  2. Add the cached figures to `session_metrics` (regenerated init migration, D6) and fill them in `recomputeSessionMetrics`; `repriceAll` recomputes them with the rollup. `error_count` holds errored tool calls (0 with no tool calls, NULL with `no_error_data` when outcomes were never recorded).
  3. `sessions/queries.ts` list query and the `sessions:list` IPC.
  4. Card: title (`ai-title`, otherwise "Untitled session · date, time"), folder name as the project for now, start time and duration, estimated cost (with a note when unpriced responses are left out), total tokens, errored tool calls, skills (from `api_messages.skill`, up to 3 then "+n"), branch (`sessions.git_branch`).
  5. Sorts: start date, cost, tokens, errors (NULL last). Filters: typed From/To start dates (D7), model (exact normalized ids), project. Search: title and project.
  6. Empty, loading, error and consent-gated states. Tests: metrics and query unit tests on a temporary database, IPC handler test, renderer tests, and an e2e spec.
- **Depends on:** nothing new.
- **Outcome:** users can browse and sort every imported session.
- **Status:** Done (2026-11-22).

### Phase 2: User data and self-evaluation ⚡/🔧

- **Scope:** detail page shell, all user-settable fields (§5), and a basic summary from existing data.
- **Tasks:**
  1. User tables and migration (no seed, D11). Default project for every session after import (D1, D12).
  2. `sessions/labels.ts` update operation and `pruneUnusedLabels`. `sessions:get`, `sessions:update` IPC. Update takes every field in one call, runs in one transaction, creates a missing project, task, task type or tag, rejects an empty project, then prunes.
  3. Detail view: label panel beside the tabs. Title (override wins), project `Combobox`, task-type and tag `TokenInput`s, task `Combobox` (all create on type, marked "New"), `RatingButtons`, rating note. One Update and Discard, edited-field highlight with "N fields edited", Update disabled when unchanged or project empty, and the leave guard (D8). Back keeps the list state.
  4. Basic summary on the **Overview** tab, plus a **Turns** tab that is a placeholder until Phase 5: cost, tokens by type, duration, active time, turns, tool calls by tool, errors, a Models table (tokens, cost, share, total), and lines added and removed. Lines come from the already imported `sessions.measured_lines_added/removed` (Claude Code's totals); NULL shows "not available" with the reason. Each figure has its certainty label. The Skills table is Phase 4 (D9).
  5. List additions: rating, task and tags on the card; rating sort; filters for task type (any of), task, tag and rating (range or "Not rated"); search over task, tags and note.
  6. Privacy: update the consent text, stored-data summary ("User labels and notes") and deletion wording (D2).
  7. Tests: a sync never overwrites user data; retention and Delete database remove it; Delete database leaves every label table empty; "Not rated" sorts last; update creates missing names and is all-or-nothing; an empty project is rejected; the leave guard blocks Back, sidebar navigation and window close.
- **Steps.** Built in two steps, each with its own report and commit:
  - **2a:** tasks 1–4, 6 and their tests, plus the list using the label title and project, and the window-close and quit guard (D13, D14).
  - **2b:** task 5 and its tests.
- **Status:** Done (2026-11-23). 2a and 2b shipped. The whole card opens the detail, not only its title.
- **Depends on:** Phase 1.
- **Outcome:** users can rate, tag, categorise and title sessions, and filter by those fields. This delivers the core self-evaluation value.

### Phase 3: Label management and bulk edit 🔧

- **Scope:** Settings → Labels (§5.1: add, rename, delete) and bulk edit (§6.3).
- **Tasks:**
  1. Add the `kept` column to the four name tables (regenerated init migration, D6; D5 applies). `labels:list` with the session count per name and whether it is unused. `labels:add` (creates a name with no sessions, `kept = 1`; refuses an existing name, ignoring case), `labels:rename` (refuses an existing name, no merge), `labels:delete` with the count stated. A project in use cannot be deleted. Each runs in one transaction on main's write connection (D13).
  2. Bulk edit: add or remove tags and task types; set task or project (with create). A confirmation names the field, the change and the count. Each runs in one transaction.
  3. `SelectionBar` on the list page; `InlineEditText` for renames in Settings → Labels. Settings → Labels has tabs per kind, an "Add" field per tab, per-row Rename and Delete (each saved on confirm), and an "Unused" marker for names with no sessions. Bulk edit is a two-pane modal (field list, editor) where choices are only staged and one Update, then a confirmation, applies them all. Prototype: `prototype/sessions_p3_final.html`.
  4. Tests: all-or-nothing transactions, pruning (a `kept` name survives it, an unkept one does not), case-insensitive name collisions on add and rename, a rename into an existing name is refused, staged bulk edits change nothing until Update.
- **Steps.** Two steps, each with its own report: **3a** Labels (`kept`, label operations, Settings → Labels) and **3b** selection and bulk edit. The list keeps its cards and filters: each card gets a checkbox, and the selection bar sits below the filters. The selection clears on page, filter, sort or search change, on leaving Sessions and after an update. It survives opening a session.
- **Status:** Done (2026-11-25). 3a and 3b built.
- **Depends on:** Phase 2.
- **Outcome:** users can tidy their projects, tags and tasks in one place and label many sessions at once.

### Phase 4: Full session summary (new imported facts) 🔧

- **Scope:** the rest of the §7.1 summary, including the **Skills** table, plus "skills used" and "main branch" taken from the new data.
- **Tasks:**
  1. Parser and import: the Skill tool's skill name, per-turn git branch, `subagent_runs` (type from `.meta.json`), compaction events, MCP servers from tool names. Decide how a subagent's responses are tied to the skill active when it started, so subagent cost and tokens can be added to that skill.
  2. Summary: cost split into main thread and subagents; **Skills table** (Skill tool calls plus attribution; tokens, cost and share per skill, cost includes the subagents the skill started, a "No skill" row, total matching the session); MCP servers; subagent runs (description read on demand); files touched (count of hashed paths); all branches; compaction count.
  3. Card: main branch = the branch with the most turns; skills from both sources.
  4. Parser fixtures for each new field. Update `Claude_Code_History_Fields.md` and `Database.md`.
- **Steps.** **4a** parser and import; **4b** attribution, summary, Overview and card.
- **Status:** Done (2026-11-25). Figures are computed per session on read (`sessions/summary.ts`, `analysis-engine/skill-attribution.ts`).
- **Depends on:** Phase 2. Needs a resync (D5).
- **Outcome:** a complete measured picture of each session, with no conversation text stored.

### Phase 5: Turn list and transcript viewer 🧩

- **Scope:** §7.2 to §7.5: fills the Turns tab (a placeholder since Phase 2), adds the Calls view and the cost figures for calls, tools and errors. Message text is read on demand and never stored.
- **Tasks:**
  1. `src/main/domains/transcript/`: stream-read the main file and subagent files, classify every entry, build the "Session start" group and the turns, merge each tool call with its result. Returns pages through `transcript:turns` (summaries) and `transcript:turn` (expanded content).
  2. Missing source file: fall back to turn rows built from stored figures, with a notice giving the reason (§3.2).
  3. Turn row and in-place expansion: prompt, replies, collapsed thinking, tool rows with "show more", highlighted errors, edits as code, nested subagent runs.
  4. Turn filters with "showing N of M", kept across sessions. Find in this session (highlight, next, previous). Progressive loading with `VirtualList`.
  5. Tests: classifier fixtures (slash commands, notifications and injected context never start a turn); a 500+ turn performance check; a privacy test that no text reaches the database, logs or diagnostics.
  6. **Calls view (5a).** `src/main/domains/sessions/calls.ts` and the `sessions:calls` IPC (D21): one row per tool call with tool, outcome, time, turn, main thread or subagent run, and response cost with "shared by n calls" (D22). Filters Errors, Tool, Subagents, Rejected, with "showing N of M", kept across sessions. Sort by time or response cost. Paging with `VirtualList`. Built from stored data, so it works with the source file missing. Clicking a row opens its turn at that call when the file is present. An Agent call also shows its run's cost, separate from its own response cost.
  7. **Turn row additions (5a figures, 5c rows).** Names of the tools that errored (first 3, then "+n") and the cost of the responses that made them, from stored data.
  8. **Overview figures (5a).** In `sessions/summary.ts`: the Tools table, one row per response (D23), and Spent on errors, direct (D24).
  9. Tests: Tools rows add up to the session cost with subagents; a parallel-call response lands in "Several tools" and its calls show "shared by n calls"; a call's cost is never summed across calls; an unpriced response gives "not available" with a reason, never 0; Spent on errors counts each response once; the Calls view works with the source file missing; sort puts NULL cost last.
- **Steps.** See `Sessions_Phase5_Plan.md`. **5a** stored-data work: tasks 6–9 (Calls view, Tools table, Spent on errors, per-turn figures). **5b** transcript reader and cache. **5c** turn list and expansion. **5d** filters, find and the call-to-turn jump. The stored-data work ships first.
- **Depends on:** Phase 4 (subagent runs, compactions).
- **Outcome:** users can review what happened in any session, turn by turn, and find the errored and expensive calls.

### Phase 6: Smoothness, outcome and efficiency 🧩

- **Scope:** all of spec §8, the smoothness filter, and the card's outcome line.
- **Tasks:**
  1. Session facts pass in the worker (D4). It reads typed prompts and edit inputs in memory and stores integers only.
  2. Detectors in `analysis-engine/signals/`, each with unit tests: tool error rate (excluding verification commands), failed-again retries, same-region edit churn, rejections, context pressure, correction-like prompts (English regex behind an interface).
  3. Label rule, "why" text, activity floors, missing-signal handling. Thresholds in one module; changing them triggers a recompute.
  4. Outcome: ended clean or on an error, last verification, commit (patterns in one file).
  5. Efficiency figures (§8.4) in the detail summary. Spent on errors adds the retry responses of failed-again chains to the direct figure from Phase 5 (D24), reusing the retry detector.
  6. UI: label and outcome line on the card, smoothness filter, signals panel with the "why".
- **Depends on:** Phase 4. Shares the classification rules with Phase 5, so put them in one module both can use.
- **Outcome:** each session has an explainable friction label and outcome facts. User ratings from Phase 2 are the baseline for tuning the thresholds.

## 4. Risks

| Risk | Mitigation |
|---|---|
| The list query slows down as history grows | Cached figures in `session_metrics` (Phase 1), indexes on `session_labels(project_id, rating)` |
| Text leaks into the database or logs (Phases 5–6) | Parser types cannot carry text; `transcript/` has no logger calls with payloads; dedicated privacy tests |
| Large `.jsonl` files block the main process | Stream reads and paged IPC; move the reader to a worker if the 500-turn check fails |
| Claude Code format drift (Skill input, meta.json) | Per-version parser fixtures; NULL plus a reason when a field is missing |
| The correction regex is noisy | Marked approximate in the UI; behind an interface so it can be replaced (§9) |
| A response cost is read as the cost of one tool call | Label it "response cost"; show "shared by n calls" on parallel calls; never sum across calls; tables that add up use one row per response (D22, D23) |
| Spent on errors is read as extra money | Present it as a slice of the session cost, with its share; say it counts responses that made an errored call, not the tool's own cost (D24) |
