# Orchestrator state

State lives in `.claude/orchestrator/` in the project. A new session must be able to resume from these files alone, without the earlier conversation.

## state.json

```json
{
  "schema": 1,
  "task": "Scaffold the project skeleton from the spec and technical breakdown",
  "status": "in_progress",
  "created_at": "2026-10-30T09:00:00Z",
  "updated_at": "2026-10-30T09:40:00Z",
  "decisions": [
    { "at": "2026-10-30T09:05:00Z", "text": "Used Electron 45.1.0 from the schedule and npm." }
  ],
  "subtasks": [
    {
      "id": "S1",
      "goal": "Scaffold Electron main, preload, and Vite config",
      "skills": [],
      "model": "sonnet",
      "review": false,
      "depends_on": [],
      "reads": ["src/shared/ipc-contract.ts"],
      "writes": ["electron/", "vite.config.ts", "package.json"],
      "check": "npm run build",
      "status": "done",
      "attempts": [
        {
          "n": 1,
          "model": "sonnet",
          "fingerprint": "tsc: cannot find module vite-plugin-electron/simple",
          "outcome": "fail"
        },
        { "n": 2, "model": "sonnet", "fingerprint": null, "outcome": "pass" }
      ],
      "usage": { "total_tokens": 84852, "duration_ms": 23332 }
    }
  ]
}
```

### Field rules

- `status` (task): `in_progress`, `blocked`, or `done`.
- `status` (subtask): `pending`, `in_progress`, `done`, or `blocked`.
- `review`: `true` for subtasks that encode a product rule; an `opus` review runs after the check passes.
- `check`: a command or an explicit condition. The orchestrator runs it itself.
- `fingerprint`: normalised error signature (see below). `null` on a pass.
- `attempts`: one entry per run. The three-strike rule reads this list.
- `usage`: copied from the subagent's result. Leave it out if the result did not report it.
- `decisions`: choices the orchestrator made without asking. These go in the final summary.

### Error fingerprint

Build it from the failing output:

1. Take the error's code or type (for example `TS2307`, `ERR_MODULE_NOT_FOUND`, `AssertionError`).
2. Add the first line of its message.
3. Remove file paths, line and column numbers, timestamps, hashes, and any number of three or more digits.
4. Lowercase and collapse whitespace.

Two failures with the same result are the same error. Compare fingerprints as strings.

## handoff.md

Rewritten at every pause, stop, and finish. Keep it short enough to read in under a minute.

```markdown
# Handoff: <task title>

**Status:** in_progress | blocked | done
**Last updated:** <timestamp>

## Done

- S1 Scaffold Electron main, preload, and Vite config (sonnet, 84,852 tokens)

## Next

- S2 Welcome page renders (depends on S1)

## Blocked (if any)

- S3 SQLite connection: `NODE_MODULE_VERSION` mismatch, three attempts (fingerprint: ...)
  Options: escalate to opus / change approach / skip

## Decisions made without you

- Electron 45.1.0 pinned.

## How to resume

1. Read this file and `state.json`.
2. Run `git status` and check for changes outside the subtasks listed above.
3. Continue from the first pending subtask.
```

## log.md

Append-only. One line per event, with a timestamp:

```
2026-10-30T09:12:04Z S1 attempt 1 sonnet fail: TS2307 cannot find module vite-plugin-electron/simple
2026-10-30T09:14:31Z S1 attempt 2 sonnet pass (npm run build)
2026-10-30T09:14:32Z S1 done
```

Do not rewrite or delete lines. If a decision reverses, append a new line that says so.

## Resume protocol

1. Read `handoff.md`, then `state.json`.
2. If `status` is `done`, tell the user and ask whether to start a new task.
3. Run `git status`. Changes in files that no subtask lists are drift: report them and ask before continuing.
4. Re-run the check of the last `done` subtask only if the drift touches its files.
5. Continue from the first subtask whose status is `pending` or `in_progress`. Treat `in_progress` as not finished: re-run its check before relying on it.
