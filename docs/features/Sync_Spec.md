# Sync: specification

Intent: what Sync should do. Principles: [Principles.md](Principles.md). What the code does today: [Sync_Implementation.md](Sync_Implementation.md), which wins where the two differ.

## 1. When a sync starts

A sync starts in only these ways, and only while consent is Granted ([Consent_Spec.md](Consent_Spec.md)):

- **Automatically on every app start.**
- **"Sync now"**, triggered manually.
- **Once after first-time source setup**, which counts as the app's first start sync.

Granting consent again, and adding, removing or editing a source ([Sources_Spec.md](Sources_Spec.md)), never start a sync. They show a "Sync now" prompt instead.

There is no periodic background sync and no on/off switch.

## 2. Behaviour

- Settings shows the current sync status and the last synced time.
- A sync never reprocesses data that is already stored, and never imports sessions excluded by retention ([Retention_Spec.md](Retention_Spec.md)).
- **Running sessions have no cost yet.** Claude Code records a session's cost when the session ends, so a session's spend appears after it ends and the next sync reads it. Until then its tokens and activity are shown, but not its spend.
- A running sync stops only when consent is revoked.

## 3. Edge cases and rules to preserve

1. Revoking consent while a sync runs cancels the sync cleanly. Data written before the cancel is kept and consistent.
2. A session that is still running has no cost. It appears after the session ends and the next sync reads Claude Code's cost record for it.
3. Deleting the database, or retention deleting a session, removes that session's cost along with it.
4. When a file fails to import, the log records the error code and a redacted message. See [Diagnostics_Spec.md](Diagnostics_Spec.md).

## 4. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| Sync runs on every start and via "Sync now"; there is no pause control. | Met | `launch.spec.ts` "seeded granted consent ... syncs at startup", "restart ... re-import is idempotent"; `dashboard.spec.ts` Sync now; `SourcesSync.test.tsx` "shows the how-syncing-works text" (no pause switch). Code: `main/app/index.ts:267` `runner.start()`. |
| A session that is still running shows tokens and activity but no spend, and its spend appears after it ends and a sync runs. | **Partial** | No spend while running: `dashboard.test.ts` "a running session (no cost-state yet) gives null spend with a reason"; `store-summary.test.ts` "counts a running session without cost"; `sections.test.tsx` no invented spend. Spend after end: `importer.test.ts` "stores per-model costs from the cost-state record". **Not covered:** no test asserts tokens are displayed for a running session, and no single test runs running, then cost appended, then resync. Code: `dashboard/dashboard.ts`, importer cost-state handling. |

### Findings (not fixed)

- The Overview banner for the `cancelled` state reads "Sync paused. Choose Sync now to resume where it stopped." (`Shell.tsx:142`). This spec says there is no pause option. The banner is a status, not a control, but its wording differs from this spec's vocabulary.

### Manual checks

- A real running Claude Code session ending, then Sync now, to see its spend appear.
