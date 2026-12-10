# Stored-data summary: specification

Intent: what the stored-data summary should show. Principles: [Principles.md](Principles.md). What the code does today: [Stored_Data_Summary_Implementation.md](Stored_Data_Summary_Implementation.md), which wins where the two differ.

## 1. Behaviour

Read-only figures that back the "stored locally" statement ([Consent_Spec.md](Consent_Spec.md)) and feed the [retention](Retention_Spec.md) and [delete](Database_Deletion_Spec.md) dialogs:

- Database size on disk
- Number of sessions
- Number of messages
- Sessions with your labels or notes (sessions whose labels the user saved at least once; [Sessions_Spec.md](Sessions_Spec.md) §3.4)
- Sessions without a recorded cost (for example, sessions that are still running)
- Oldest and newest activity

The summary is hidden until consent is granted.

## 2. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| Sessions with your labels or notes is shown, counting only labels the user saved. | Met | `summary.test.ts` "counts sessions with saved labels"; `DataPrivacy.test.tsx` "shows the figures". Code: `store/summary.ts`, `StoredData.tsx`. |
| Stored-data summary shows size, sessions, messages, sessions without a recorded cost, oldest and newest activity. | Met | `store-summary.test.ts` (sessions, messages, oldest and newest, no-cost, size); `DataPrivacy.test.tsx` "shows the figures" (size, sessions, messages, no-cost). The oldest and newest labels are not asserted in the renderer test. Code: `store/summary.ts:getStoredDataSummary`, `StoredData.tsx:87-88`. |
