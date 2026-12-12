# Issue: missing line changes and hard-to-find tool calls in a session

Status: open, not implemented. Found 2026-12-10 on the session "Projects spec prototype" (`c3a73f53-b313-4a48-b293-2831ff0e457d.jsonl`).

## Goal

1. Measure lines added and removed per session accurately.
2. Show users every tool call in the Sessions Turns view.

## Problem 1: no line changes for the session

### Symptom

The session overview shows lines added and removed as "not recorded", although the session contains a `Write` (a 42 KB file) and an `Edit`.

### Root cause (verified)

- Line totals are read only from `cost-state` records (`parseCostState`, `src/main/domains/importer/parser/index.ts:164-172`). They are stored in `sessions.measured_lines_added` and `measured_lines_removed` with MAX semantics (`src/main/domains/importer/import.ts:275-288`). NULL means unmeasured.
- This session file has no `cost-state` record, so both values stay NULL. The UI shows "not recorded" (`src/main/domains/sessions/detail.ts:222`).
- Nothing derives line counts from the Edit or Write tool calls themselves.

### Survey of 50 Cognivo session files (all Claude Code 2.1.308)

- 29 have `cost-state`. In none of them with edits was the total 0, so `cost-state` is reliable when present. An earlier assumption that it was unreliable was wrong.
- 170 of 171 Edits carry `toolUseResult.structuredPatch` on the following user record.
- Of 88 Writes, 75 are `type: "create"` (full content in the result) and 13 are updates with a patch.
- Counting `+` and `-` lines in the patches matches `cost-state` exactly for Edits (for example session 7aefdec7 gives 555 added / 23 removed on both). Creates differ by 1 line per file, because Claude Code counts `split('\n')`.
- `cost-state` includes subagent edits (session 1e816d64: main 127 plus subagent 52, about 181 total), so subagent files must be summed too.
- Counting from the tool input is wrong. Write updates cannot be measured from `content`, and diffing `old_string` against `new_string` overcounts (session cb66461c gives 416/72 against a true 296/131).

### Limits no approach can fix

Edits made through Bash (Python, `sed`, redirects, `cp`) leave no signal. In this session, turns 2 and 3 changed `projects_page.html` with Python and created `projects_page_list_variants.html` with `cp`. Any derived total is a lower bound.

### Decisions (from the user)

- Show derived line counts with a "≥" prefix, because Bash edits are not counted.
- Always use the derived value, since `cost-state` is not always present. `cost-state` is no longer the source shown.
- NotebookEdit: not decided. No samples were found, so leave it out until there is data.

### Recommended approach

1. **Parser.** In `parseUser` (`parser/index.ts:108`), compute `lines_added` and `lines_removed` from `toolUseResult` for each `tool_result`:
   - Edit and MultiEdit: count `+` and `-` lines in `structuredPatch`.
   - Write create: count `content.split('\n')` as added.
   - Write update: use the patch.
   - Anything else, or a missing result: NULL.
   Add the two fields to `ToolResultRecord` (`parser/types.ts:74`). Keep only the integers. Do not persist content, in line with the importer's counts-only rule.
2. **Schema.** Add nullable integer columns `lines_added` and `lines_removed` to `tool_events` (`src/main/store/schema.ts:121`) with a new migration (only `0000_init.sql` exists). NULL means not measurable.
3. **Import.** Extend the `toolResult` statement (`import.ts:344`) to set them with `COALESCE`, so re-import is idempotent and a result that arrives in a later batch still lands.
4. **Session total.** Sum `tool_events.lines_added` and `lines_removed` per session across the main file and subagent files, and return that from `sessions/detail.ts` (around lines 108 and 222). Label it derived, with the rule "Edit/Write tool results; Bash edits not counted".
5. **UI.** In `OverviewTab.tsx:332-343`, render the value as "≥ +N / -M". Keep `cost-state` stored, but it is no longer what the UI shows.
6. **Backfill.** The importer resumes from `source_files.bytes_read` (`import.ts:437-438`) and has no parser-version mechanism, so existing sessions will not gain the values. Either reset `bytes_read` to 0 in the migration, or add a `parser_version` column that forces a re-read. Upserts are keyed on `tool_use_id` and `message_id`, so re-import is safe.

### Rejected options

- File-history backups under `~/.claude/file-history/<session>/`: only cover files that Edit or Write tracked, have no final snapshot, and need file content read at import time.
- `git diff`: mixes in the user's own edits, needs a repository, and changes over time.

## Problem 2: the Turns view appears to show only Write and Edit

### Symptom

For the same session, the Turns view appears to show only the Write and Edit calls, while the conversation history has more.

### Verified: nothing is dropped

- The JSONL has 24 tool_use blocks (Bash 13, Read 7, Skill 1, AskUserQuestion 1, Write 1, Edit 1). There are no duplicate message ids, no sidechains and no subagent directory.
- The database (`~/Library/Application Support/cognivo/cognivo.db`) has the same 24 `tool_events` rows, `source_files.status = ok`, and 3 `turns` rows. Running the real `classifyRecord` and `isTypedPrompt` over the file groups them as 16, 5 and 3 calls per turn.
- `src/main/domains/transcript/build.ts:139-170` pushes every call, `src/main/domains/transcript/operations.ts:156` returns all entries, and `ExpandedTurn.tsx` renders every `tool` entry as a `ToolRow`. No tool-name allowlist exists in `src`.

### Likely cause (inferred, not reproduced in the running app)

`ToolRow.tsx` shows Edit old/new text and Write content through `CodeBlock` with no `maxLines`, and `CodeBlock.tsx:35` caps a block only when `maxLines` is set. This Write is 493 lines, so it renders as a block thousands of pixels tall inside the 680px virtual list (`TurnList.tsx:368`). The other calls are one-line rows with results capped at 6 lines, so they are easy to miss.

### Recommended fix

Pass `maxLines` to the Edit and Write `CodeBlock`s, with an expand toggle, collapsed by default.

### To confirm

A screenshot of the Turns view for this session. If Read and Bash rows are truly absent from the DOM, the cause is something else (for example a stale renderer cache) and this analysis does not explain it.

## Tests needed

- Per-version fixtures: Edit with a patch, Write create, Write update, MultiEdit, a missing result, a subagent edit, and a Bash-only change (expect NULL).
- Parser tests assert counts only and that no text is persisted.
- A temporary-database importer test for a re-run, and for a `tool_result` arriving in a later batch.
- A `tests/backend/domains/transcript/build.test.ts` case for the capped Write block.

## Open questions

- Is NotebookEdit in scope?
- Should the "≥" label be explained in a tooltip (Bash edits not counted)?
