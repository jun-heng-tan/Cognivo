# Recovery screen: specification

Intent: what the recovery screen should do. Principles: [Principles.md](Principles.md). What the code does today: [Recovery_Implementation.md](Recovery_Implementation.md), which wins where the two differ. Reset mechanics: [Database_Deletion_Implementation.md](Database_Deletion_Implementation.md).

## 1. Behaviour

If the database fails to open, fails to migrate, or comes from a **newer app version** than the one running, the normal interface is not shown. Instead the app shows a recovery screen:

- Shows the **error code** (never the raw error text or file paths).
- Offers **Reset database and relaunch**, which deletes only the database files. Settings and logs are kept.
- For the newer-version case, offers **Quit** as an alternative so the user can reinstall the newer version instead of losing data.
- States that imported data is rebuilt from Claude's files after the reset, subject to retention ([Retention_Spec.md](Retention_Spec.md)).

## 2. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| The recovery screen resets only the database and offers Quit for newer-version databases. | Met | `Recovery.test.tsx` "offers Quit only for newer_version"; `boot.test.ts` "deleteDatabaseFiles keeps settings.json and logs", "quit only works for newer_version"; `recovery.spec.ts` three codes. Code: `ipc/index.ts:registerRecoveryIpc`. |

### Manual checks

- Packaged build: relaunch after Reset database (the e2e tests use a dev build and skip if relaunch cannot occur).
