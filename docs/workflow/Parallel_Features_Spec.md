# Parallel features: specification

Intent: how several Claude Code sessions each build a different feature at the same time and each end in a GitHub PR that the user reviews. Landing a PR is in [Rebase_PR_Spec.md](Rebase_PR_Spec.md). Feature specs are in [../features](../features).

Status: **Draft**, 2026-12-12. Nothing in this spec is built yet. The launch is manual.

## 1. Principles

- **One feature, one worktree, one branch, one PR.** Branch `feat/<slug>`, worktree `Cognivo_Root/Cognivo-worktrees/<slug>`. `<slug>` comes from the spec file name.
- **Sessions do not know about each other.** No session checks other sessions or open PRs. The user resolves overlaps when rebasing ([Rebase_PR_Spec.md](Rebase_PR_Spec.md)).
- **No tokens on an unclear spec.** A cheap read-only plan runs first and stops on blocking gaps.
- **Small contexts.** Planning, each task and the finish step are separate fresh sessions that hand off through files.
- **Resumable.** A crash, usage limit or lost connection costs at most the current task.
- **The user merges.** No session merges a PR or pushes to `main`.
- **No budget cap.** Cost is controlled by the stage split and the 3-retry rule (§8).

## 2. Prerequisites (Phase 0)

| # | Item | Owner |
|---|---|---|
| P1 | Rotate the GitHub token that is embedded in the `origin` URL. Install `gh` and run `gh auth login`. Reset `origin` to a plain HTTPS URL. | User |
| P2 | **Hidden-window e2e mode.** In e2e the app does not show or focus a window and hides its dock icon, so e2e does not take the keyboard or mouse. Today the window is shown at `src/main/app/index.ts` (`ready-to-show`). The switch is an env var set by the e2e launcher. Specs that need real focus opt out. | Build |
| P3 | **e2e lock.** One machine-wide lock around e2e, so only one e2e run executes at a time. Others wait. | Build |
| P4 | Spec template (§3). | Build |
| P5 | Permission allowlist and denylist (§10) in `.claude/settings.json`. | Build |
| P6 | Note the worktree location in the root `CLAUDE.md`, which says development happens in `./Cognivo`. | Build |

## 3. Input: the feature spec

A spec in `docs/features`, or a prompt pasted at launch. A spec is **ready** when it has:

- Goal and non-goals.
- Acceptance criteria, each testable.
- Areas and files it may touch.
- `plan-approval: required | no`. Use `required` for schema, IPC or destructive changes.
- Open questions, which must be empty before launch.

A spec that covers too much is not planned. The plan role proposes a split into sub-features, and each one is launched as its own session.

## 4. Launch: `scripts/start-feature.sh`

| Command | Effect |
|---|---|
| `start-feature.sh <spec>` | Create worktree and branch, `npm ci`, `npm run rebuild`, run the plan role, then the task and finish roles. Refuses if the branch exists. |
| `... --resume <slug>` | Continue at the first unfinished task (§8). |
| `... --interactive` | Run task sessions interactively instead of headless. For the first runs. |
| `... --clean <slug>` | After merge: remove the worktree, delete the branch, archive the run folder. |

Limits: at most **3 live sessions**. Each worktree has its own `out/`, so builds never overwrite each other. The script passes the model per role.

## 5. Roles

The roles are contracts. How they are packaged as skills is decided in the skill restructure. The script drives them, because it alone can choose models, take the e2e lock, chain sessions and resume.

### 5.1 Plan (Opus, headless, read-only)

- **Inputs:** the spec, the matching `docs/features` files, `Principles.md`, the code areas the spec names.
- **Does:** checks the spec is ready (§3), lists gaps (§6), groups the work into **tasks** (§5.2).
- **Outputs:** `plan.md` in the run folder, or `questions.md` if any gap is blocking. Every plan revision is kept (`plan.v1.md`, `plan.v2.md`).
- **Stops:** on any blocking gap (notify, no PR). With `plan-approval: required`, waits for the user to approve the plan.
- **Never** changes the repo.

`plan.md` lists tasks. Each task has its steps, the acceptance criteria they cover, what it depends on, and why the boundary is there. Steps that share files or build on each other stay in one task. Unrelated steps are separate tasks.

### 5.2 Implement a task (Sonnet, fresh session per task)

- **Inputs:** the spec, `plan.md`, earlier `handoff.<n>.md` files, `git log`. Nothing else.
- **Does:** builds its task, one commit per step, ticks the steps in `plan.md`. Runs lint, typecheck and the unit tests for what it touched.
- **Outputs:** commits, and `handoff.<n>.md`: what was built, decisions made, files changed, what the next task must know.
- **Stops:** same error 3 times, or a blocker (§8).
- Tasks run one after another in the same worktree, never in parallel. Headless and chained by default.

### 5.3 Finish (Sonnet, fresh session)

- **Inputs:** the spec, `plan.md`, all handoffs, the branch diff.
- **Does:** runs the full suite (lint, typecheck, unit, e2e through the lock). Checks every acceptance criterion against code and tests. Fixes small gaps. Updates the feature's Implementation doc and the Spec's acceptance section. Creates the PR (§9).
- **Stops:** on a large gap. It opens a Draft PR with `BLOCKED` (§8).

## 6. Gaps

A gap is **blocking** if filling it wrongly would change:

1. A shared contract: IPC types in `src/shared`, the DB schema, or the `settings.json` shape.
2. User-visible behavior or copy that the spec, `Principles.md` and the Implementation docs do not settle.
3. A destructive or irreversible action.
4. Two docs that disagree.
5. An acceptance criterion that cannot be tested as written.

Everything else is **assumable**: internal names, file placement that follows existing conventions, helper structure, test fixtures, styling that follows the frontend design guideline. Each assumption is listed in the PR. When unsure, treat the gap as blocking.

## 7. Run folder

`Cognivo_Root/.feature-runs/<slug>/`, outside the repo. It survives worktree removal.

| File | Content |
|---|---|
| `spec.md` | Snapshot of the spec when planning ran. |
| `plan.v*.md` | Every plan revision. The latest is current. |
| `questions.md` | Blocking questions, from the plan role or a blocked task. |
| `answers.md` | The user's answers, edited by hand. |
| `handoff.<n>.md` | One per finished task. |
| `session` | Session ids, for resume. |
| `logs/` | One log per headless session. |

## 8. Blocked, answering, resume

- **Blocked at planning:** `questions.md`, a notification, no PR. The user edits the spec or `answers.md` and reruns `start-feature.sh <spec>`.
- **Blocked in a task or finish:** the work is committed, and a **Draft PR** opens with a `BLOCKED` section at the top: what is done, the exact question, the options with a recommendation, and the last failure and its output.
- **Answering:** the user can write `answers.md`, answer in the terminal when `--resume` finds it empty, or comment on the PR. All three are read on resume.
- **Retry rule:** the same error 3 times stops the task.
- **Resume:** `--resume <slug>` restarts the first unfinished task, using its commits, the ticks in `plan.md` and the handoffs. A usage limit stops the chain and notifies the user. There is no automatic retry loop.

## 9. Pull request

- Description: **Why**, **What changed** by area, **Assumptions**, **Not done**, **Tests run** with commands and results, **How to try it**.
- **Acceptance checklist** copied from the spec, each item ticked with a link to the test or file that proves it.
- The final plan in a collapsed section.
- One commit per step.
- A note if the diff is larger than the spec implied.
- Screenshots for UI changes.
- `graphify-out/` is not committed.

## 10. Permissions and notifications

- **Allowed without asking:** read and edit inside the worktree. The npm scripts `test`, `typecheck`, `lint`, `rebuild`, `db:generate`, and e2e through the lock. `git add`, `commit` and `push` for the feature branch only. `gh pr create` and `gh pr view`. `graphify`.
- **Denied:** pushing to `main`, force pushes by sessions, anything outside the worktree, `.env` and credential files.
- **Notifications** (macOS) when a session finishes, is blocked or hits a limit.

## 11. Phases

| Phase | Content |
|---|---|
| 0 | Prerequisites (§2). |
| 1 | `start-feature.sh`, the three roles, the PR step. Rebase by hand until Phase 2. |
| 2 | The rebase skill ([Rebase_PR_Spec.md](Rebase_PR_Spec.md)) and `--clean`. |
| Later | CI and a GitHub merge queue, automatic retry after a usage limit, cost per feature tracked in Cognivo. |

## 12. Decisions

| # | Decision |
|---|---|
| D1 | Specs come from `docs/features` or a pasted prompt. |
| D2 | Launch is manual through a script. |
| D3 | Opus plans, Sonnet implements. |
| D4 | A read-only plan runs first and stops on blocking gaps. No PR is raised then. |
| D5 | Tasks that are unrelated run as separate fresh sessions and hand off through files. |
| D6 | Task sessions run headless and chained. `--interactive` is optional. |
| D7 | Every PR targets `main`. Sessions ignore each other. The user resolves conflicts. |
| D8 | All checks run before a PR: lint, typecheck, unit, e2e. e2e runs once, in the finish role. |
| D9 | e2e runs locally with a hidden window and a lock. |
| D10 | Plans and answers live in a run folder outside the repo. The plan is always saved. |
| D11 | `plan-approval` is per spec. The default is no approval. |
| D12 | Same error 3 times stops a task. No budget cap. |
| D13 | The user merges. `gh` and token fixes are prerequisites, done by the user. |
| D14 | Maximum 3 live sessions. |

## 13. Open points

- The name of the env var for the hidden-window e2e mode, and which specs need real focus.
- The notification mechanism for macOS.
