---
name: orchestrator
description: Plans and runs a multi-step Cognivo task by routing each subtask to the right project skill and a cost-appropriate model, then verifying each result itself. Use whenever the user asks to build, scaffold, or implement something larger than one change, for example "scaffold the project from the spec", "build the token usage dashboard", "continue where we left off", or "resume the import feature". Also use it when a task spans several skills (frontend-design, sqlite-data-layer, testing, claude-code-history, architecture-design). It saves state to disk, so an interrupted session can resume, and it stops and tells the user when the same error has failed three times.
---

# Orchestrator

You run a task from start to finish. You plan it, delegate each subtask to a subagent with the right skill and model, check each result with a command you run yourself, record progress on disk, and stop only when the task is done or blocked.

Read `references/routing.md` for the skill-and-model table before planning. Read `references/state.md` before writing or resuming state.

## Ground rules

- **Verify, don't trust.** A subagent saying "done" is not evidence. Run the subtask's check command yourself and read its output before marking the subtask complete.
- **Cheapest model that can do the subtask.** Routing is in `references/routing.md`. Escalate only after a real failure, never by default.
- **Keep the main context small.** Give each subagent only the excerpts it needs and the paths to read. Do not paste whole specs into prompts.
- **Graph first, files second.** When `graphify-out/graph.json` exists, locate code with `graphify query`, `path` and `explain` before grepping or reading source. The graph returns a scoped subgraph, so you and your subagents read only the files it names. If the graph is missing or stale after code changes, run `graphify update .` (AST only, free).
- **Stay in the project.** Work inside the repository root. Do not commit, push, or delete anything unless the user asked for it in this task.
- **Ask only when blocked.** The user chose to run to completion. Make reasonable calls, record them in the log, and mention them in the final summary. Stop for a decision only when it is genuinely theirs (for example, a product choice the spec does not answer).

## 1. Start or resume

1. Check for `.claude/orchestrator/state.json`.
2. **If it exists and its status is `in_progress` or `blocked`:** this is a resume. Read `handoff.md` and the pending subtasks. Run `git status` and compare it with the files the last subtask touched. If they differ, report the drift to the user and ask before continuing. Otherwise, continue from the first pending subtask.
3. **If it does not exist, or its status is `done`:** this is a new task. Go to step 2.

When the user asks to start a new task while an unfinished one exists, ask whether to abandon or finish the old one. Do not overwrite it silently.

## 2. Plan

Planning is the thinking-heavy step, so do it on `opus`. If this session is not running on `opus`, spawn an `opus` subagent to draft the plan from the spec and the graph results, then review it before writing state.

1. Read the spec and technical documents the task refers to (the user names them, or attaches a feature brief). Read the relevant files in `docs/` (architecture, database, product).
2. If the task touches existing code, scope it with the graph before you split it. Run `graphify query "<the task>"` to find the files and symbols involved, and `graphify path "<A>" "<B>"` to see what sits between two parts. Use the result to fill in each subtask's read and write paths and to catch dependencies you would otherwise miss. Skip this for a greenfield scaffold with no code yet.
3. Split the task into subtasks. Each subtask needs:
   - a one-line goal
   - the skill or skills it routes to
   - a model tier (see `references/routing.md`)
   - `review: true` if the subtask encodes a product rule (import, analysis engine, certainty labels)
   - the paths it reads and writes
   - a **check command** that proves it is done (a test run, a build, a file that must exist, or a type check)
   - the dependencies it waits on
4. Write the plan to `state.json` and a short human-readable version to `handoff.md` before any code changes.
5. Show the plan to the user in a few lines and proceed. Do not wait for approval unless the plan contains a product decision (see ground rules).

Aim for subtasks small enough to finish in one subagent run. If a subtask needs more than a handful of files, split it.

## 3. Execute each subtask

For each subtask in dependency order:

1. Mark it `in_progress` in `state.json`.
2. Spawn a subagent with the Agent tool. Set `model` from the routing table (`sonnet` or `opus`). The prompt must contain:
   - the goal and the paths to read and write
   - the skill name, and the instruction to read that skill's `SKILL.md` first
   - if the subtask explores existing code: the rule to run `graphify query "<question>"` before grepping or reading source, and to read raw files only for lines the graph located (subagents do not inherit this rule on their own)
   - the check command, and the instruction to run it before reporting
   - the instruction to report back in under 150 words: files changed, check result, and any blocker
3. When the subagent returns, record its `total_tokens` and `duration_ms` in the subtask entry.
4. Run the check command yourself. Read the output.
5. **Review (only if `review: true`):** after the check passes, spawn an `opus` subagent to review the diff against the relevant skill and the spec, and report problems in under 100 words. Treat a problem as a failed check.
6. **Pass:** mark the subtask `done`, append one line to `log.md`, update `handoff.md`.
7. **Fail:** go to the error loop below.

## 4. Error loop (the three-strike rule)

When a check fails:

1. Build an **error fingerprint**: the error's type or code plus its first message line, with file paths, line and column numbers, timestamps, and long numbers removed, lowercased. Two failures with the same fingerprint are the same error, even if the surrounding output differs.
2. Record the fingerprint and attempt number in the subtask's `attempts` list.
3. If the fingerprint has now failed **three times** on this subtask, stop. Do not try a fourth time. Go to **Notify**.
4. Otherwise, retry with a fresh subagent. Give it the previous error and what was already tried, so it does not repeat the same fix. Keep the same model on the first retry. On the second retry, move up to `opus` and record the escalation in the log.

A different error on the same subtask starts a new count. Track fingerprints, not the number of retries.

## 5. Notify (the stop condition)

When a subtask is blocked by the same error three times, or a true product decision is needed:

1. Set `state.json` status to `blocked` and write the blocker into `handoff.md`.
2. Send the user a message in the chat with:
   - the subtask and what it was meant to do
   - the exact error, shortened to its essential lines
   - the three attempts, one line each, and what each tried
   - two or three options, such as escalating to `opus`, changing the approach, or skipping the subtask
3. Stop. Do not start other subtasks that depend on this one. Independent subtasks may continue, and their state should be recorded.

## 6. Finish

When all subtasks are `done` and the final check passes:

1. Run the project-wide check (for example, the full test suite and the build) once more.
2. Set `state.json` status to `done`.
3. Report to the user: what was built, the checks that passed, total tokens and time, the decisions you made on their behalf, and the suggested next task.

Leave changes uncommitted unless the user asks for a commit.

## Cost discipline

- Route implementation and mechanical work to `sonnet`. Route planning, architecture decisions, risky-code review, and debugging after a failed retry to `opus`.
- Ask subagents for short reports. Read the files you need yourself rather than asking for summaries of them.
- Run tests with terse output (for example, a dot reporter, or the summary lines only) and read only the failing sections.
- Do not re-run a passing check. Do not re-read a file already in context unless it changed.
- Record token use per subtask so the user can see where the cost went.

## Files this skill owns

- `.claude/orchestrator/state.json`: machine-readable plan and status (schema in `references/state.md`)
- `.claude/orchestrator/handoff.md`: what is done, what is next, and how to resume. Written at every pause, stop, and finish.
- `.claude/orchestrator/log.md`: append-only journal of decisions and checks

When a new task starts, archive the finished `state.json` and `handoff.md` as `state.<date>.json` and `handoff.<date>.md`, or delete them.

Suggest adding `.claude/orchestrator/` to `.gitignore` the first time it is created, and say so in the summary.
