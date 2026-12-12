# Projects build: progress ledger

Working ledger for building [Projects_Spec.md](../Projects_Spec.md) by [Projects_Plan.md](../Projects_Plan.md). Delete this folder in Phase 6 once `Projects_Implementation.md` covers everything.

Branch: `feat/projects-page`. Started 2026-12-12.

## How to resume (read this first)

If you are a new agent picking this up (for example after a usage limit or network failure), the user may simply say: *"Read `docs/features/projects-build/PROGRESS.md` and continue orchestrating the Projects build."* Then:

1. Read this file, then `../Projects_Plan.md`, `../Projects_Spec.md`, and the plan file of the first phase that is not `done`.
2. Run `git log --oneline -15`, `git status` and `git diff --stat`. Uncommitted changes are work from a step that may have been cut off.
3. Run `npm run typecheck` and the tests the plan names for that phase. Do not trust checkboxes alone: a ticked step whose tests fail is not done.
4. Continue from the first unchecked step (or redo a half-done one). Keep ticking steps in the phase plan as you finish them and update the table below.
5. Role: you are the **orchestrator**. For each phase, launch one subagent that (a) writes `phase-N-plan.md` without changing code, then (b) after your review, implements it. You verify (typecheck, lint, tests, `graphify update .`), update docs, commit, and move on. Phases run **sequentially**. e2e tests run in the phase that adds them.
6. The user does not approve plans. Record every decision made on their behalf in the **Decisions log** below; it is reported to them at the end.

Rules for every subagent prompt: run `graphify query "<question>"` before grepping or reading source (see `CLAUDE.md`); all SQL lives in `src/main/store/` repositories, domains are logic only; follow the `frontend-design`, `testing` and `sqlite-data-layer` skills; never modify `../References`; do not commit (the orchestrator commits).

## Phase status

| Phase | Status | Plan | Commit | Notes |
|---|---|---|---|---|
| 1. List backend + Overview on labels | not started | [phase-1-plan.md](phase-1-plan.md) | | |
| 2. List UI | not started | phase-2-plan.md | | |
| 3. Detail backend | not started | phase-3-plan.md | | |
| 4. Detail UI | not started | phase-4-plan.md | | |
| 5. CSV export | not started | phase-5-plan.md | | |
| 6. Docs close-out | not started | phase-6-plan.md | | |
| Final review | not started | | | |

Statuses: `not started` → `planning` → `plan approved` → `implementing` → `verifying` → `done`.

## Decisions log (made by the orchestrator on the user's behalf)

| # | Phase | Decision | Why |
|---|---|---|---|
| OD1 | setup | Branch `feat/projects-page` created from `chore/code-clean-up` (HEAD `502b852`), carrying the untracked plan and `Skills_Restructure_Spec.md`. | User chose a new branch from the current one. |

## Open issues

None yet.
