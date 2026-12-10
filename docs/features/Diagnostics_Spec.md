# Diagnostics: specification

Intent: what Diagnostics should do. Principles: [Principles.md](Principles.md). What the code does today: [Diagnostics_Implementation.md](Diagnostics_Implementation.md), which wins where the two differ.

## 1. Behaviour

- **Log folder location**, with **Reveal in Finder**.
- Version information: **app version** and **database schema version**.
- Diagnostics gives the user the log location only. It is not a report to copy and send, so it makes no claim that logs are safe to share.
- Available in every consent state ([Consent_Spec.md](Consent_Spec.md)).

## 2. What the log records

- When a file fails to import, the log records the **error code and error message**, with file paths and any quoted text removed. It does not record the file path or line numbers. The database record of the failed file keeps the actual file path.
- Logs never contain message content. Everything stays on the device.
- Per sync, the log also records how many lines were skipped for each reason code (counts only).

## 3. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| Diagnostics shows only the log folder location with Reveal in Finder, and version information (app and database schema). It does not claim logs are safe to share. | Met (code read) | `Settings.test.tsx` "Diagnostics > shows values and reveals the log folder"; `ipc-consent.test.ts` diagnostics. No test asserts the absence of a safe-to-share claim; this was verified by reading `Diagnostics.tsx` (only the description, log folder, Reveal, app and schema version) and a search for "share" (none). Code: `Diagnostics.tsx`. |

### Manual checks

- Reveal in Finder opens the real folder (e2e and unit tests stub `shell.openPath`).
