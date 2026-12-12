# Retention: specification

Intent: what Retention should do. Principles: [Principles.md](Principles.md). What the code does today: [Retention_Implementation.md](Retention_Implementation.md), which wins where the two differ.

## 1. Setting

"Keep data for": **Forever** (default), **30**, **90**, **180**, **365 days**, or a **custom** number of days.

## 2. What is deleted

Retention works at the **session level**. The UI and this spec both state this.

- A session is deleted when its **last activity is older than the retention period**.
- A session that has had new activity within the period is kept **in full**, including its older messages. A session is updated whenever new messages arrive, so active sessions do not expire.

## 3. When it runs

- **Automatically after every sync**, including the startup sync ([Sync_Spec.md](Sync_Spec.md)).
- **Immediately when the user saves a new period.**
- It also runs when consent is revoked, if the user changes the setting (there is just no automatic enforcement while no sync runs).

## 4. Importing and the cutoff

- The cutoff is *now minus the retention period*, and it is remembered across database deletion ([Database_Deletion_Spec.md](Database_Deletion_Spec.md)).
- During sync, sessions whose last activity is before the cutoff are **not imported**, even though they still exist in Claude's files. Deleted sessions therefore do not come back.

## 5. Changing the period

| Change | Effect | Confirmation |
| ------ | ------ | ------------ |
| **Shorter** (including Forever to a number) | Deletes sessions outside the new period. Irreversible. | Typed confirmation (**DELETE**). The dialog states how many sessions will be deleted. |
| **Longer** (including a number to Forever) | Deletes nothing. The next sync re-imports sessions that are inside the new period and still present in Claude's files. | Standard confirmation. The dialog explains the re-import. |

The retention section states: *"Longer periods bring back anything still in Claude's files. Anything Claude has already removed cannot be recovered."*

## 6. Warnings

- Enabling retention warns that deletion is permanent. Claude Code may itself remove old history, so a deleted session may not be recoverable from Claude's files.
- The default is Forever.

## 7. Edge cases and rules to preserve

1. Retention changes made while consent is revoked delete immediately on save (with the same confirmations) and shape the next sync.
2. Deleting the database does not reset the retention cutoff, so expired sessions stay excluded after the relaunch.
3. Retention deleting a session removes that session's cost along with it.

## 8. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| Retention deletes whole sessions by last activity, runs after every sync and on save, and is never undone by a database deletion. | Met | `retention.test.ts` "expires by last activity: an old start with recent end is kept in full"; `importer.test.ts` "retention cutoff during import" (applied in each run); `ipc-retention.test.ts` "with DELETE removes exactly the expired sessions"; `retention.spec.ts` both tests; `delete-database.spec.ts` (old session still excluded after relaunch, retention setting unchanged). Code: `importer/import.ts:146`, `domains/retention/operations.ts:saveRetentionChange`, settings-store retention. |
| Shortening retention requires typed confirmation with a session count; lengthening explains the re-import. | Met | `DataPrivacy.test.tsx` "shorter with sessions needs typed DELETE, shows the count", "longer explains the re-import, never sends confirm"; `ipc-retention.test.ts` "shorter ... needs DELETE and changes nothing without it"; `retention.spec.ts` (dialog "Delete 3 sessions?", DELETE is case-sensitive, "Nothing is deleted now."). Code: `domains/retention/operations.ts:saveRetentionChange`. |
| Retention removes a session's cost together with the session. | Met | `retention.test.ts` "cascades cost and rollup rows" (session_model_costs, usage_rollup, api_messages). Code: foreign-key cascade in `schema.ts`, `applyRetention`. |

### Findings (not fixed)

- `retention:preview` (`src/main/domains/retention/operations.ts:81-90`) has no consent check and returns a count of sessions to delete while consent is revoked; `retention:save` returns `sessionsDeleted`. Both are aggregate counts derived from stored history. This is intended so retention works while revoked, but it is a channel that exposes session-derived data when revoked. `ipc-retention.test.ts` "works when consent is revoked" asserts it as intended.
