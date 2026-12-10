# Database deletion: specification

Intent: what Delete database should do. Principles: [Principles.md](Principles.md). What the code does today: [Database_Deletion_Implementation.md](Database_Deletion_Implementation.md), which wins where the two differ.

## 1. Behaviour

- **Deletes all imported data and the user's labels and notes** (the database and its companion files). Labels cannot be re-imported; the next sync gives each session its folder's project again.
- **Keeps:** consent, sources, retention setting and logs.
- **Never touches** Claude's own history files.
- **The app relaunches automatically.** The dialog says so before the user confirms. When it comes back, consent is still Granted, so the normal startup sync runs and re-imports what the retention setting allows ([Retention_Spec.md](Retention_Spec.md)).
- Anyone who wants a full reset can revoke consent first ([Consent_Spec.md](Consent_Spec.md)), then delete the database.
- Available in every consent state.

## 2. Confirmation

Typed confirmation (**DELETE**). The dialog describes what is deleted, what is kept, and that the app will relaunch.

## 3. Sequence

Any running sync is cancelled and fully stopped before deletion. Deletion is never attempted while a sync is writing.

## 4. Edge cases and rules to preserve

1. Deleting the database does not reset the retention cutoff, so expired sessions stay excluded after the relaunch.
2. Deleting the database removes each session's cost along with the session.

## 5. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| Delete database requires typed confirmation, relaunches the app, and keeps settings. | Met | `DeleteDatabase.test.tsx` "dialog states deleted, kept and relaunch; confirm needs exact DELETE"; `database-delete.test.ts` ("deletes only db files; settings, logs, Claude files and retention survive", order test); `delete-database.spec.ts` (relaunch, new inode, consent, sources and retention equal). The e2e test skips if relaunch cannot occur in the environment. Code: `store/reset.ts`, `ipc/index.ts` databaseDelete. |
| Delete database removes a session's cost together with the session. | Met | `database-delete.test.ts` real-files test (db files removed). Code: `deleteDatabaseFiles`. |

### Manual checks

- Packaged build: relaunch after Delete database (the e2e test uses a dev build and skips if relaunch cannot occur).
