# Sessions: specification

Intent: what the Sessions Dashboard and Session Management should do. Principles: [Principles.md](Principles.md). There is no implementation document yet; when one exists it wins where the two differ.

Status: **Draft**, agreed through a design interview on 2026-11-22. Detail layout and editing rules (section 7) revised 2026-11-23 after the Phase 2 prototype. Built-in task types removed in Phase 2 planning (2026-11-23). Labels can add names, and merge dropped, in Phase 3 planning (2026-11-25). Calls view and cost attribution (sections 7.4 and 7.5) added 2026-12-03.

## 1. Scope

- **Claude Code sessions only.** Nothing other providers would need is built in yet.
- A new **Sessions** item in the sidebar. The session detail is a sub-view of Sessions, not a separate sidebar item.
- **Back** from the detail returns to the list with its filters, sort, search and page unchanged.
- Filling Overview's "rated sessions" and "session health" placeholders is **out of scope**. This feature only makes that data available.

## 2. Key terms

- **Session:** one Claude Code conversation (one main `.jsonl` file plus its subagent files).
- **Turn:** one prompt the user actually typed, plus everything Claude did until the next typed prompt. Slash commands, task notifications, and injected context are logged by Claude Code as `type: "user"` but are **not** prompts. They are classified separately (see section 7.2) and never start a turn.
- **Subagent run:** a sidechain run started from a turn (`subagents/agent-<id>.jsonl` plus `agent-<id>.meta.json`).
- **Response:** one API response from Claude, counted once by message ID. It has its own tokens and estimated cost.
- **Response cost (of a tool call):** the cost of the response that made the call. It is not the cost of running the tool (section 7.5).
- **User data:** everything the user enters: project choice, task types, task, tags, rating, rating note, and title override.

## 3. Privacy and storage

1. **Conversation text is never stored.** Message text (prompts, replies, thinking, tool inputs and results) is read from the source `.jsonl` when a session's detail is opened. It is held in memory only and never written to the database or logs. The only other read is at import: typed-prompt text and edit-tool inputs are read in memory to compute the counts in section 8 (correction-like prompts, churned files), and only those integers are stored.
2. **Source file missing:** if the source `.jsonl` has been deleted or moved (for example by Claude Code's own cleanup), the detail still shows the editable fields, the summary, and the turn list built from stored figures. A notice says message text is unavailable and why. Expanding a turn shows the same reason.
3. **Newly stored by this feature:**
   - user data (section 5);
   - the **type** of each subagent run and the id of the call that started it (never its description);
   - the **skill name** from each Skill tool call (the name only, never the arguments);
   - **every git branch** a session touched (today only one is stored).
   - Compaction events, the per-response context-window size, and the counts and figures behind the smoothness signals, outcome facts and efficiency figures (section 8), as counts and numbers only.
4. **Consent:** the consent text is updated to list user labels and notes, skill names, and counts derived from your prompts and edits, ([Consent_Spec.md](Consent_Spec.md) section 5). The consent policy version is not bumped, because the app has not been released. "User labels and notes" is added to the stored-data summary ([Stored_Data_Summary_Spec.md](Stored_Data_Summary_Spec.md)) and to the deletion wording.
5. **Claude's files are never modified.** Every change in this feature updates Cognivo's database only.

## 4. Lifecycle of user data

- User data is kept **separately from imported and derived data**, so a sync, re-import, or recompute never overwrites it.
- **Retention:** when retention deletes a session, its user data is deleted with it, permanently ([Retention_Spec.md](Retention_Spec.md)). Lengthening the period may re-import the session, but its user data does not come back.
- **Delete database** removes all user data ([Database_Deletion_Spec.md](Database_Deletion_Spec.md)).
- Project, task, tag, and task-type **names** do not outlive their sessions: a name no session uses any more is removed. The exception is a name the user **added in Labels** (section 5.1): it stays, even with no sessions, until the user deletes it there. Retention deletes sessions only, so it stays. Delete database removes it.

## 5. Session fields the user can set

| Field | Values | Default | Notes |
| ----- | ------ | ------- | ----- |
| **Title** | Free text | Claude Code's own title (the `ai-title` record), otherwise **"Untitled session · ‹date, time›"** | A title the user enters always wins over the imported one. No prompt text is ever used as a title. The detail does not show Claude Code's title as a separate line. |
| **Project** | One per session | The project named after the last segment of the session's working folder (`cwd`). Folders with the same last segment share a project. Unknown `cwd` gives "Unknown". | The user picks an existing project or types a new name to create one. Changing it affects this session only. Later sessions from the same folder still get the folder's default project. |
| **Task type** | Any number per session, chosen from the list or typed to create a new one | Empty | Starts empty. Type a name to create one. **Never auto-classified.** |
| **Task** | One free-text value per session (e.g. `JIRA-123`) | Empty | Autocomplete from tasks already used. A name that does not exist is created. No link to external trackers in v1. |
| **Tags** | Any number, free-form | Empty | Autocomplete from tags already used. Never auto-applied. |
| **Rating** | 1 to 5, shown as five numbered buttons labelled "1 = Poor" and "5 = Excellent" (not stars) | **Not rated** (never shown as 0) | Can be cleared. |
| **Rating note** | Optional free text | Empty | Stored. |

Git branch is **not** editable.

### 5.1 Labels (managing names)

A **Labels** section in Settings lists projects, task types, tasks, and tags, each with the number of sessions using it.

- **Add** creates a name with no sessions, for a project, task type, task or tag. A name that already exists (ignoring case) is refused. An added name is shown as "Unused" until a session uses it, and is **not** removed automatically when unused (section 4). Names created by typing on a session behave as before and are removed when unused.
- **Rename** applies to every session using the name. A rename to a name that already exists is refused (names are not merged). A change of case only is allowed. An active Sessions filter on the name follows a rename, and is removed by a delete.
- **Delete** a name in use asks first, stating how many sessions it is removed from. If that number changed meanwhile, nothing is deleted and the new number is shown. A project in use cannot be deleted. Its sessions must be moved first.

## 6. Sessions list

### 6.1 Contents

- **10 sessions per page**, newest first.
- **Sort by:** start date, estimated cost, total tokens, errored tool calls, rating.
- **Filters** (combinable):
  - project;
  - task type (a session matches if it has **any** of the selected types);
  - task;
  - tag;
  - date range, by **session start time**: typed From and To dates, both optional, each a whole local day;
  - model;
  - rating (a value range, or "Not rated");
  - smoothness (Smooth, Mixed, Rough).

  Git branch is **not** a filter.
- **Search** covers stored fields only: title, task, tags, rating note, and project. Message text is not searchable from the list because it is not stored.
- **Subagent runs are not listed.** Their cost and tokens are included in the parent session.
- **Running sessions** are not tracked live. A session still running appears after the next sync (startup sync or **Sync now**) with its data so far and no special badge, and fills in on later syncs.

### 6.2 Session card

Each card shows these items. None of them include conversation text.

- title and project;
- start time and duration;
- estimated cost (certainty: estimated);
- total tokens;
- errored tool calls;
- rating, or "Not rated";
- skills used: up to 3, then "+n";
- task, task types, and tags;
- smoothness label and the outcome line (section 8);
- main branch: the branch with the most turns.

### 6.3 Bulk edit

The user can select several sessions on the current page and:

| Field | Bulk action |
| ----- | ----------- |
| Tags | Add or remove. Never replaces existing tags. |
| Task types | Add or remove. |
| Task | Set, replacing the existing value. |
| Project | Set, replacing the existing value. The user can create a new project from the same control. |
| Rating | Not available in bulk. |

A confirmation names the field, the change, and the number of sessions affected.

- **Selecting.** Each card has a checkbox, and "Select all on this page" sits above the cards with the number selected. The filters stay visible.
- **The selection is cleared** by a change of page, filter, sort or search, by leaving Sessions, and after an update. Opening a session and Back keeps it. After a sync, only sessions still on the page stay selected.
- **Staged.** Choices change nothing until Update and its confirmation. Closing with staged changes, or closing the window, asks first (section 7's leave guard).
- If a selected session is no longer stored, or a session would have more than 50 tags or task types, nothing changes.

## 7. Session detail

**Layout.** A label panel with the editable fields (section 5) stays visible beside the detail. The detail has two tabs: **Overview** (section 7.1) and **Turns** (sections 7.2 and 7.3). The page heading shows the title that would win.

**Editing.**

- One **Update** button saves every field in one transaction, with **Discard** beside it. Update is disabled when nothing has changed or when the project is empty (a session always has a project).
- Edited fields are highlighted, and the panel shows "N fields edited". It does not list what changed.
- A project, task, task type or tag that does not exist is created on Update. It is marked "New" until then.
- **Leave guard.** With unsaved edits, Back, sidebar navigation, moving to another session and closing the window are blocked by a dialog with two choices: **Keep editing** and **Discard and leave**.

### 7.1 Overview tab

**Summary.** Every figure carries its certainty label. A missing value shows "not available" with the reason, never 0.

| Figure | Certainty |
| ------ | --------- |
| Estimated cost, split into main thread and subagents | Estimated |
| Tokens: input, output, cache read, cache write | Measured |
| Duration (first to last activity) and active time (sum of turn durations) | Measured |
| Number of turns | Measured |
| Tools table: calls, errors, tokens and cost per tool (section 7.5) | Counts measured, cost estimated |
| Errored tool calls | Measured |
| Spent on errors: cost and share of the session (section 7.5) | Estimated |
| MCP servers used | Measured |
| Subagent runs: one row per run with type, description (read on demand), skill, model, tokens, cost, tool calls and errors; the first 5, then "Show all" | Measured, cost estimated |
| Files touched (a count, since paths are stored hashed) | Measured |
| Lines added and removed (Claude Code's own session totals; "not available" when it recorded none) | Measured |
| Skills table: tokens, cost and share per skill (below) | Tokens measured, cost estimated |
| Models table: tokens, cost and share per model (below) | Tokens measured, cost estimated |
| Git branches (all) | Measured |
| Smoothness signals and label, each with a "why" (section 8.1, 8.2) | Measured or derived, per signal |
| Outcome: ended, last verification, commit (section 8.3) | Measured |
| Thinking tokens (part of output), API time (Claude Code's own total), rejected tool calls | Measured |
| Effort, Claude Code version and entrypoint | Measured |
| Compactions: count, time, trigger, tokens before and after | Measured |
| Compactions, step count and efficiency figures (section 8.4) | Measured or derived, per figure |

**Skills and Models tables.** Each is its own card on the Overview tab. Every row shows tokens (measured), estimated cost (estimated) and share of the session's cost, and a total row matches the session totals.

- **Skills:** rows come from Skill tool calls and Claude's skill attribution. A skill's cost and tokens **include the subagents it started**. Each response belongs to one skill, and responses with none go in a "No skill" row, so the rows add up to the session total. A subagent response takes the skill of the response that started its run (followed up through nested runs), else its own. A skill that was called but has no attributed responses is listed with its calls and "No responses attributed". A session with no skill shows one line instead of the table.
- **Models:** one row per model used.

### 7.2 Turns tab

**Classifying entries.** Each `.jsonl` entry is classified as one of:

- typed prompt;
- slash command;
- task notification or agent update;
- injected context;
- assistant text;
- thinking;
- tool call;
- tool result;
- compaction summary;
- system.

Only typed prompts start turns. Anything that comes before the first typed prompt forms a leading "Session start" group. A skill or custom slash command that Claude Code writes as a human prompt (`origin.kind: 'human'`) counts as typed: it starts a turn and is shown as a slash command entry (Sessions_Plan D32).

**Turn row** shows:

- a preview of the prompt (from the source file, in memory only);
- time and duration;
- tokens and estimated cost;
- number of tool calls;
- number of errored tool calls, with the names of the tools that errored (the first 3, then "+n") and the estimated cost of the responses that made them (section 7.5);
- skills used;
- a mark if the turn contains a compaction;
- a mark if the turn spawned a subagent.

**Filters.** These combine, show "showing N of M", and are kept when moving between sessions:

- All;
- Prompts;
- Slash commands;
- Tool calls, with a picker for specific tools;
- Errors;
- Subagents;
- Compaction.

**Find in this session:** a text search over the content loaded in memory. It highlights matches and moves between them.

**Long sessions:** the turn list loads progressively and uses virtual scrolling, so sessions with 500+ turns stay responsive.

### 7.3 Expanded turn

Clicking a turn **expands it in place** and shows, in order:

- the user's prompt;
- Claude's text replies;
- thinking, collapsed by default;
- each tool call **merged with its result** in one row, with long output cut off and a "show more";
- errors, highlighted;
- edits shown as their input in code form (inline diffs are deferred);
- each **subagent run** the turn started: agent type, description, cost, tokens, and errors, with its own entries viewable inside the expanded turn.

### 7.4 Calls view

The Turns tab has a **Turns | Calls** switch. Turns is the default. **Calls** lists every tool call in the session, one row each, in time order, so a user can find an errored or expensive call without opening turns. It is built from stored figures, so it also works when the source file is missing (section 3.2), though without the tool input and output.

A row shows:

- the tool name (for MCP, the server and tool) and the turn it belongs to;
- the outcome: succeeded, errored or rejected;
- the time;
- the response cost (section 7.5), marked "shared by n calls" when the response made several calls;
- whether it ran in the main thread or in a subagent run, with the run's type;
- for an Agent call, the run's cost, tokens and errors, beside its own response cost.

**Filters.** These combine, show "showing N of M", and are kept when moving between sessions:

- Errors;
- Tool, with a picker;
- Subagents (calls made inside runs, and the calls that started them);
- Rejected.

**Sort:** time, or response cost (not available last). Clicking a row opens its turn expanded at that call (section 7.3) when the source file is present.

### 7.5 Cost attribution

Every cost figure is built from response costs, and every cost is estimated.

- **Tool call.** Its response cost is the cost of the response that made it. That includes the response's text and thinking, so it is not the cost of running the tool. When a response made several calls, each call shows the same figure marked "shared by n calls". Costs are never summed across calls. To total, sum responses.
- **Tools table (Overview).** One row per tool with calls, errors, and the tokens and cost of the responses that made only that tool's calls. A response with calls to several tools goes in a "Several tools" row, and a response with no call (a text reply) in "No tool call". Each response is in exactly one row, so the rows add up to the session cost, subagents included.
- **Subagent run.** Its cost is the sum of its responses, already counted once in the parent session (section 11.5). The Agent call that started it shows the run's cost beside its own response cost, and never adds the two.
- **Spent on errors.** The cost of responses that made an errored call, each response counted once, with its share of the session cost. From Phase 6 it also includes the responses that retried the call in a failed-again chain (section 8.4). It is a slice of cost already counted elsewhere, not an extra amount. It does not say the error caused the cost.
- **Missing cost.** A response with no price shows "not available" with the reason, never 0. A figure that left such responses out says how many.

## 8. Session smoothness and outcome

**This is new work.** `session_metrics` already has the signal and `health_group` columns, but no code calculates them today (`src/analysis-engine/session-metrics.ts` writes token totals only and marks every signal `not_computed_yet`).

The label measures **friction only**: whether anything visibly went wrong along the way. It does not say whether the work got done. Outcome is a separate set of facts shown beside it (section 8.3) and never changes the label.

### 8.1 Smoothness signals

Each signal has a **Mixed** and a **Rough** level. A signal below its activity floor is **not scored** and shown as "not enough activity".

| Signal | Definition | Mixed | Rough | Floor | Certainty |
| ------ | ---------- | ----- | ----- | ----- | --------- |
| Tool error rate | Tool results with `is_error` true ÷ all tool calls. Test, lint, type-check and build commands that fail are **excluded** here, because section 8.3 covers them. | 10% or more | 25% or more | 20 tool calls | Measured |
| Failed-again retries | The longest run of consecutive failures with the same key. Key: the command line for shell tools, server + tool + arguments for MCP, tool + file path otherwise. | 2 | 3 or more | None | Derived |
| Edit churn | Files where the **same region** was edited 3 or more times (section 8.5). | 1 or more files | 3 or more files **and** at least 30% of edited files | Rough needs 5 edited files | Derived |
| Rejections | Permission decisions where the user rejected a tool call (`user_reject`). Classifier rejections do not count. | 1 or more | 2 or more **and** at least one other signal at Mixed or above. Never Rough alone. | None | Measured |
| Context pressure | The highest share of the model's context window used by any response: (input + cache read + cache write) ÷ window size. If the window size is unknown, "not available". | 80% or more | 95% or more | None | Derived |
| Correction-like prompts | Typed prompts that look like a correction or frustration (section 8.5). Approximate. | 1 or more | 3 or more | 5 typed prompts | Derived (approximate) |

Interruptions are **not** a v1 signal. Claude Code's `interrupted` flag has not been seen set in real data.

### 8.2 Label

| Label | Rule |
| ----- | ---- |
| **Rough** | Any scored signal is at its Rough level |
| **Mixed** | Not Rough, and any scored signal is at its Mixed level |
| **Smooth** | Everything else |

- Stored in the existing `health_group` column as `smooth` / `mixed` / `rough`, shown to the user as Smooth / Mixed / Rough.
- The label applies to **every** session, however short. A session with too little activity to score any signal is Smooth, and the "why" says "too little activity to judge".
- The "why" lists each signal that set the label, with its value and threshold, and notes that the correction-like prompt signal is approximate.
- If a signal needed for the rule is not available, the label is computed from the rest and the "why" says which signal was missing.
- **Thresholds are starting values** to be tuned against real data, using the user's ratings as the reference. Changing them recomputes derived data and never touches user data.

### 8.3 Outcome

Three facts, shown beside the label and never blended into it. Each says "not available" when it cannot be determined.

| Fact | Definition |
| ---- | ---------- |
| Ended | "Clean" or "on an error": whether the last tool result in the main thread has `is_error` true |
| Last verification | Whether the last test, type-check, lint or build command passed, failed, or none ran. Commands are recognised from the command line of shell tool calls by a fixed pattern list. A command that matches no pattern is not counted. |
| Commit | Whether a `git commit` command succeeded in the session. Informational only: a session without a commit is never marked down, because many good sessions do not commit. |

The card shows a compact line, for example "Ended clean · tests passed · committed". The detail shows all three with the evidence.

### 8.4 Information shown with the signals

None of these changes the label. They appear in the detail summary only, not on the card.

| Figure | Definition |
| ------ | ---------- |
| Compactions | Count, plus the tool error rate before and after the first compaction |
| Step count | Total tool calls, shown beside context pressure |
| Spent on errors, with retries | Adds the cost and tokens of the responses that retried a failed call in a failed-again chain to the direct figure in section 7.5, as a share of the session total. Replaces the earlier turn-level waste share. |
| Autonomy ratio | Tool calls per typed prompt |
| Loops | Number of runs where the same tool is called 3 or more times in a row with the same key, successful or not |
| Time to first edit | Active time and number of turns before the first edit or write |
| Cache hit ratio | Cache read ÷ (input + cache read + cache write) |
| Subagent error rate | Errored tool calls ÷ tool calls, across the session's subagent runs |

### 8.5 Detection rules

- **Same-region edits.** Within one file, an edit re-edits a region if its `old_string` overlaps text an earlier edit in the session wrote (`new_string`), or repeats an earlier `old_string`. A `Write` after earlier edits to the same file counts as a whole-file rewrite and re-edits every region. Edits made through shell commands, such as `sed`, cannot be seen, and the "why" says so.
- **Correction-like prompts.** The detector looks only at **typed prompts** (never tool results, replies or injected context), and only prompts of 80 characters or fewer that start with a correction cue, such as "no,", "that's wrong", "undo", "revert", "stop", "I said" or "that's not what I". It is English only and uses a fixed pattern list (regex) in its own file with its own tests. It sits behind a small interface (prompt text in, yes or no out) so a different detector can replace it later.
- **Text is read at import, in memory only** (section 3.1). Only the resulting integers are stored. No matched text and no phrase is stored. This is the one exception to the rule against matching signals on text, and it covers the correction detector only.
- **Verification and commit patterns** live in one file so they are easy to extend.

## 9. Deferred (not in v1)

- Folder rules (folder to project) and merging projects
- Detecting prompt edits and `/rewind` forks as a rework signal (omnilogue `branches.rs`)
- Interruptions as a smoothness signal, once detection is proven
- An encoder model for correction detection, and correction detection beyond English, once the regex has been compared with ratings
- API errors and rate limits as friction signals (the history files hold no such data today)
- An in-app view comparing the label with ratings
- Live session badge and file watching
- Export (including a mode that keeps only metadata), session minimap, commit-to-session linking, detecting repeated tasks
- Copying the resume command, copying the session ID, revealing the source file, Alt+↑/↓ prompt jumping
- Inline diffs for edits
- Context added per tool call, estimated from the rise in input and cache tokens between responses. To be checked on real sessions first.
- Splitting one response's cost between parallel calls
- Filling Overview's health and rating placeholders

## 10. Borrowed from references

Both projects are MIT-licensed. Ideas are adapted, not copied. Any adapted code keeps its copyright notice.

| Idea | Source |
| ---- | ------ |
| Classifying entries so slash commands, notifications, and injected context are not counted as prompts | omnilogue `src/components/MessageViewer/helpers/messageKinds.ts` |
| Tool call and result merged into one row, with a lifecycle and a verdict | omnilogue `src/components/transcript/ToolRow.tsx`, `toolOutcome.ts` |
| Combinable turn filters that are kept across sessions | omnilogue `FilterToolbar.tsx`, `filterSlice` |
| Flat message filters by role, content type and error, and a dash for a value that was not recorded | omnilogue `messageDisplayFilter.ts`, `InlineTokenUsage.tsx` |
| Title priority: the user's title wins over Claude's | omnilogue `getSessionDisplayName` |
| User data kept apart from imported data, keyed by session ID | omnilogue `src/types/metadata.types.ts` |
| Failed-again retry linking | agent-beacon `endpoint/dashboard/lenses/failures.lens.html` |
| Context-window pressure, with "unknown" rather than a guess | agent-beacon `internal/tokens/contextwindow.go` |
| Subagent detection via the `subagents/` folder and `.meta.json` | agent-beacon `internal/claudesession/store.go` |
| Counting a streamed response once (by message ID and request ID) | agent-beacon `internal/claudesession/usage.go`. Check that Cognivo's importer already does this. |

## 11. Edge cases and rules to preserve

1. No path in this feature writes message text to the database, logs, or diagnostics. Text read at import (section 3.1) yields integers only.
2. A sync never changes user data. A user-entered title survives a later `ai-title` record.
3. "Not rated" and "not available" are never shown or sorted as 0. In a sort, they come last.
4. Changing a session's project never changes the default project for later sessions from the same folder.
5. Subagent cost and tokens are counted once, inside the parent session.
6. Every page of this feature is gated on consent, like the rest of the app.
7. Bulk edits and label renames or deletions apply in one transaction: either all affected sessions change or none do.
8. Cost slices (turn, skill, model, tool, subagent run, spent on errors) are views of the same response costs. A table that claims to add up (Skills, Models, Tools) puts each response in exactly one row. A call's response cost is never summed across calls.

## 12. Acceptance

Status per criterion below.

| Criterion | Status | Evidence |
|---|---|---|
| Sessions list: 10 per page, newest first, with the sorts, filters, and search in section 6.1. Filters, sort, and page survive opening a session and coming back. | In progress | Phase 1: start, cost, token and error sorts; project, model and date filters; title and project search; state kept when leaving the page (`tests/backend/domains/sessions/queries.test.ts`, `tests/e2e/sessions/sessions.spec.ts`). Phase 2b: rating sort (Not rated last), task type (any of), task, tag and rating filters (range or Not rated), search over task, tags and note (`queries.test.ts` "labels: filters, sort, search and card fields", `Sessions.test.tsx` "label filters", `session-detail.spec.ts`). Smoothness comes in Phase 6. |
| Session cards show the fields in section 6.2 and no conversation text. | In progress | Title, project, start, duration, cost, tokens, errors, skills, branch (Phase 1); rating or "Not rated", task, task types and tags (Phase 2b, `Sessions.test.tsx` "labels on the list"). Clicking anywhere on a card opens the detail. Main branch by turns and skills from both sources (Phase 4, `queries.test.ts`). Smoothness and outcome come in Phase 6. |
| Project, task types, task, tags, rating, note, and title can be set from the detail, and bulk edit follows section 6.3. A sync never overwrites them. | Met | Phase 2a: every field set from the detail (`tests/backend/domains/sessions/labels.test.ts`, `SessionDetail.test.tsx`, `tests/e2e/sessions/session-detail.spec.ts`); a sync never changes them (`tests/backend/integration/labels-survive-sync.test.ts`, e2e). Phase 3b: bulk edit (`tests/backend/domains/sessions/bulk-edit.test.ts`, `BulkEdit.test.tsx`, `review.test.tsx`, `tests/e2e/sessions/bulk-edit.spec.ts`). |
| The Labels section adds, renames and deletes names across all sessions, with confirmation for delete. An added name with no sessions is kept and shown as "Unused". | Met | Phase 3a: `tests/backend/domains/sessions/label-names.test.ts`, `tests/backend/domains/sessions/label-operations.test.ts`, `labels.test.ts` and `retention.test.ts` (kept names survive pruning), `Labels.test.tsx`, `tests/e2e/settings/labels.spec.ts`. |
| The detail page reads message text from the source file on demand, never stores it, and degrades as in section 3.2 when the file is gone. | Met | Phase 5b/5d: `tests/backend/domains/transcript/operations.test.ts` (privacy: no text in tables, database files, logs or diagnostics), `tests/e2e/sessions/transcript.spec.ts`, `turn-detail.spec.ts` (expand, Find and call to turn leave no text in the database or WAL; missing file shows the reason and the stored row), `TurnList.test.tsx`. |
| Turns start only at typed prompts. The turn filters in section 7.2 work and persist. Turns expand in place with subagent runs shown. | Met | Phase 5b: `tests/backend/domains/importer/classify.test.ts`, `turn-assignment.test.ts`. Phase 5c/5d: `turn-filter.test.ts`, `TurnList.test.tsx`, `ExpandedTurn.test.tsx` (entries in order, thinking collapsed, Edit and Write blocks, subagent "View entries"), Find in this session (`TurnList.test.tsx`, `turn-detail.spec.ts`; steps only through filtered turns, D34), `turns.spec.ts`, `turn-detail.spec.ts`. |
| The Calls view lists every tool call with outcome and response cost, filters by error, tool, subagent and rejection, and works with the source file missing. The Tools table and Spent on errors follow section 7.5, and the Tools rows add up to the session cost. | Met | Phase 5a: `tests/backend/domains/sessions/calls.test.ts`, `detail.test.ts`, `CallList.test.tsx`, `session-detail.spec.ts`. Phase 5d: a call opens inside its turn (`TurnsTab.test.tsx`, `turn-detail.spec.ts`), also with the file missing (stored row and reason). |
| Smoothness signals, the label and its "why", the outcome facts, and the information figures are calculated as in section 8 for every session. Only integers derived from prompts and edits are stored. | Not started | |
| The detail has one Update and a Discard. Edited fields are highlighted without listing changes. Update is disabled when nothing changed or the project is empty. Leaving with unsaved edits is blocked (Keep editing or Discard and leave). | Met | `SessionDetail.test.tsx`, `Shell.test.tsx` "leaving a session with unsaved edits", `tests/backend/app/unsaved-guard.test.ts`; e2e covers Back, the sidebar and window close. ⌘Q uses the same guard (unit-tested only). |
| Typing a new project, task, task type or tag creates it on Update, and a name no session uses any more is removed. | Met | `labels.test.ts` (create, case-insensitive reuse, all-or-nothing, prune), `retention.test.ts`; "New" marker in `Combobox.test.tsx`, `TokenInput.test.tsx`. |
| The Overview tab shows Skills and Models tables (tokens, cost, share, total) with skill cost including subagents. | Met | Phase 4: `skill-attribution.test.ts`, `detail.test.ts` "session extras", `subagent-descriptions.test.ts`, `SessionDetail.test.tsx`, `session-detail.spec.ts`. |
| Retention and Delete database remove user data with the session. Consent text, policy version, stored-data summary, and deletion wording are updated. | Met | `retention.test.ts`, `database.test.ts`, `tests/e2e/data/delete-database.spec.ts`; copy in `ConsentDetails.tsx`, `StoredData.tsx`, `DeleteDatabase.tsx`, `Retention.tsx` (policy version stays 1, D2). |
