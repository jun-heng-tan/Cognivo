# Routing: skills and models

Use this table to choose the skill to read and the model to pass to the Agent tool (`sonnet` or `opus`). The model is the cheapest tier that can do the work reliably. Escalate only after a real failure (see the error loop in `SKILL.md`).

## Skill routing

| Kind of subtask                                                                | Read these skills                          | Model    |
| ------------------------------------------------------------------------------ | ------------------------------------------ | -------- |
| Electron main process, preload, electron-vite or electron-builder config        | none (read the existing code in `src/main`) | `sonnet` |
| Renderer entry, routing, the Welcome page, basic components                    | `frontend-design`                          | `sonnet` |
| Visual design of a screen (layout, type, colour)                               | `frontend-design`, `dataviz` (for charts)  | `sonnet` |
| Database connection, migrations, import writes, queries                        | `sqlite-data-layer`                        | `sonnet` |
| Unit, integration, and IPC tests; fixtures                                     | `testing`                                  | `sonnet` |
| Writing test fixtures from the template, boilerplate test files                | `testing`                                  | `sonnet` |
| Parser for Claude Code history files                                           | `claude-code-history`, `sqlite-data-layer` | `sonnet` |
| Analysis engine rules (cost, signals, health)                                  | `testing` (for the rule tests), the spec   | `sonnet` |
| Plan a task: split it, write check commands, find dependencies                  | the skills the task touches                | `opus`   |
| Architecture design question or decision                                       | `architecture-design`                      | `opus`   |
| Debugging after an escalation, or a root-cause question                        | the relevant skill for the area            | `opus`   |
| Find where something lives, what calls it, or what a change touches            | `graphify` (query, path, explain)          | `sonnet` |
| Create a file from a known template, rename or move files                      | none                                       | `sonnet` |
| Run a command, read its output, report pass or fail                            | none                                       | `sonnet` |
| Format or lint fixes with no logic change                                      | none                                       | `sonnet` |

Notes:

- If a subtask touches Electron APIs, have the subagent check the installed Electron version in `package.json` rather than assuming one.
- `architecture-design`: give it the design question and the relevant `docs/architecture/` files, not the whole codebase. When the question concerns existing code, also hand it the relevant `graphify path` or `explain` output as evidence.
- The graph indexes `src/` and `docs/` only (`.graphifyignore` excludes `.claude/skills/`), so it answers questions about the app, not about these skills. Answers about code that changed after the last `graphify update .` can be stale.
- The import and the analysis engine are where the product's honesty rules live. Implement them on `sonnet` even when the code looks simple, and mark the subtask `review: true` so `opus` reviews the diff after its check passes (see `SKILL.md`).

## Model tiers

| Tier     | Use for                                                             | Do not use for                                                |
| -------- | ------------------------------------------------------------------- | ------------------------------------------------------------- |
| `sonnet` | Implementation, tests, mechanical edits, running commands, graph lookups | Architecture choices, planning, unexplained failures after two attempts |
| `opus`   | Planning, architecture decisions, root-cause debugging, risky-code review | Routine work; it is the most expensive tier |

## Escalation

- Retry on `sonnet` first.
- On the second failure of the same error, move to `opus` and say so in the log.
- The third failure of the same error stops the subtask and notifies the user. Do not escalate past that point without asking.

## Keeping a subtask cheap

- Give the subagent the smallest set of files that lets it work.
- Name the skill, but do not paste its contents into the prompt; the subagent reads it.
- Say what a finished result looks like in one or two lines.
- Ask for a report under 150 words.
