# Rebase PR: specification

Intent: what the skill that brings one PR up to date with `main` must do. The user runs it once per PR. PRs land one after another, so history stays linear. Where PRs come from: [Parallel_Features_Spec.md](Parallel_Features_Spec.md).

Status: **Draft**, 2026-12-12. This spec defines behavior only. How it is packaged as a skill is decided in the skill restructure.

## 1. Principles

- **Works on one PR branch.** Never touches `main` and never merges.
- **Resolves only what is clear.** Anything that needs a judgment about intent goes to the user.
- **Verifies after the rebase.** The full suite runs every time, not only what the feature touched.
- **The user clicks merge.** The merge method is **Rebase and merge**, which keeps one commit per step.

## 2. Input

A PR number or branch. The PR must belong to a `feat/<slug>` branch, and the worktree must be clean.

## 3. Steps

1. Fetch. Rebase the branch onto the latest `main`.
2. Resolve conflicts (§4).
3. Rebuild generated files (§5).
4. Run the full suite (§6).
5. Push with `--force-with-lease` to the PR branch only.
6. Report.

## 4. Conflicts

**Resolve without asking** when both sides' intent is clear:

- Edits to different parts of a file.
- Import lists and other sorted lists that both sides extend.
- Rows added to doc tables by both sides.
- `package-lock.json`: take `main`'s version and run `npm install`.

**Stop and ask** when:

- Both sides changed the same function or block.
- The conflict is in `src/shared` IPC types, the DB schema or the `settings.json` shape.
- A resolution would change user-visible behavior.
- The skill is not sure.

When it stops, it shows each conflict, what each side meant, and its suggested resolution. It continues once the user decides.

## 5. Generated files

- **`graphify-out/`:** never merged by hand. Run `graphify update .` after the rebase.
- **`0000_init.sql`:** before release there is one migration file, regenerated from `schema.ts` ([Sessions_Plan.md](../features/Sessions_Plan.md), D6). It is never merged by hand. After the schema is resolved, run `npm run db:generate`.
- **`package-lock.json`:** see §4.

## 6. Verification

Always the full set, through the e2e lock with the hidden window ([Parallel_Features_Spec.md](Parallel_Features_Spec.md) §2): lint, typecheck, unit, e2e. On a failure the skill reports it and does not push. It does not try to fix feature code. Fixing is a new feature session or the user's own work.

## 7. Output

A short report: what was rebased, which conflicts were resolved and how, which needed the user, test results, and the pushed commit. The PR is ready for the user to click **Rebase and merge**.

## 8. After merge

Cleanup is not part of this skill. `start-feature.sh --clean <slug>` removes the worktree, deletes the branch and archives the run folder.

## 9. Open points

- Whether the regenerated `graph.json` is committed to the PR branch or rebuilt on `main` after merge. The root `CLAUDE.md` says a committed `graph.json` is rewritten whole, so committing it on each PR would conflict on every later PR.
- Whether this skill should also handle a rebase that a later merge makes stale, or the user simply runs it again.
