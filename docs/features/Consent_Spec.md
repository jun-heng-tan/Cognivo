# Consent: specification

Intent: what Consent should do. Principles: [Principles.md](Principles.md). What the code does today: [Consent_Implementation.md](Consent_Implementation.md), which wins where the two differ.

## 1. States

| State | Meaning |
| ----- | ------- |
| Not granted | First run, or consent has never been given. |
| Granted | The user has consented to the current policy version. |
| Revoked | The user withdrew consent. Stored data and settings are kept. |
| Outdated | Consent was given under an older policy version. Treated as Not granted until the user consents again. |

## 2. Gating rules

- **Settings is always reachable**, in every state.
- **Every other page is unavailable** unless consent is Granted. The **consent pop-up** (section 3) is shown when the app opens without consent. After the user chooses "Not now" in it, every gated page shows an **inline blocked state** instead (section 3.1), not the pop-up again.
- When consent is not Granted, Settings shows a notice with a "Grant consent" action. Features that read history ([Sources](Sources_Spec.md), [Sync](Sync_Spec.md)) are disabled. These keep working: [Delete database](Database_Deletion_Spec.md), [Retention](Retention_Spec.md) and [Diagnostics](Diagnostics_Spec.md).
- After revoking, stored data remains but is hidden until consent is granted again. The revoke confirmation says exactly this. While consent is Revoked, Settings also shows how much data is still stored (section 4).

## 3. Consent pop-up

- Non-dismissible: no close button, no Esc, no click-outside dismissal. The only ways out are the visible actions below.
- Shows the "what the app reads and stores" details (section 5) and these actions:
  - **Grant** (primary).
  - **Not now** (secondary, always shown). Closes the pop-up and stays on the current page. It does not navigate: the user reaches Settings through the sidebar or the consent banner on Settings pages. Nothing is stored or changed.
  - **Quit app** (shown on first run only, when consent has never been given).
- Beside the actions, the pop-up says what a user without consent can still do: use Settings, [Delete database](Database_Deletion_Spec.md), [Retention](Retention_Spec.md) and [Diagnostics](Diagnostics_Spec.md).
- One shared pop-up is used everywhere, including first launch. There is no separate first-run consent screen.
- After **Grant**:
  - **First-time user (no sources saved):** the pop-up continues to **source setup** ([Sources_Spec.md](Sources_Spec.md)). One sync starts when setup is complete, as the app's first sync.
  - **Returning user (at least one source saved):** the path step is skipped. No sync starts. Sources & sync shows a "Sync now to read your history" prompt.
- A new consent policy version re-shows the consent details but never the source setup step.

### 3.1 First-run steps

- The first-run flow shows a step indicator: "Step 1 of 2: Consent", then "Step 2 of 2: Choose your Claude folder".
- Before the first sync starts, the user is told what it will do, for example: "Reading your history now. This may take a few minutes." Progress is shown while it runs, and the user can leave the page without stopping it.
- **Resume:** if the app is closed after Grant but before setup completes, consent stays Granted. The next launch treats the user as first-time (no sources saved) and resumes at source setup, not at the consent step.

### 3.2 Inline blocked state

- When the user has chosen "Not now", or navigates to a gated page without consent, the page shows an inline blocked state instead of the pop-up: a short explanation, a **Grant consent** action that opens the consent details, and the shared consent banner (Grant action, plus an "Open Data & privacy" link for more information).
- The pop-up is not re-shown on each navigation. It appears again only on the next app launch without consent.

## 4. Consent management in Settings

- Shows: current state, date consent was granted, and policy version.
- **Revoke:** asks for confirmation, stops any running sync, and prevents further syncing. No data is deleted.
- **Revoked notice:** while consent is Revoked, Settings shows how much data is still stored on this device (session count and size) with a **Delete it now** shortcut to [Delete database](Database_Deletion_Spec.md). The figures come from the stored-data summary (`data:summary`), which is allowed while Revoked and returns aggregates only, never titles, paths or per-session data.
- **Grant / Re-grant:** shows the consent details, then follows the returning-user flow in section 3. After a Re-grant:
  - A confirmation says consent is restored and the user's data is visible again.
  - The "Sync now" prompt shows how stale the data is, for example "Last synced 12 days ago" (or "Never synced" if there was no completed sync), and offers a one-click **Sync now**.
- There is no "pause sync" option. A running sync stops only when consent is revoked.

## 5. What the app reads and stores

The consent details must state, in plain language:

- **What is read:** Claude Code history files in the user's Claude folder(s). Only metadata is extracted: timestamps, model names, token counts, tool usage, and similar usage fields. Message text is not stored.
- **What is stored locally:** usage records and the costs Claude Code recorded (per session and per model), **session titles, and full working-directory paths** (which may include the user's account name and project names), git branch names, skill, MCP server and subagent type names, compaction times and token counts, file-path fingerprints, and the labels and notes the user enters (title, project, task, task types, tags, rating and rating note).
- **Where it lives:** on this device only. Nothing is uploaded or made available to any cloud service.
- **How to control it:** revoke consent, set the retention period, or delete the database.

Any change to what is stored requires updating this text and increasing the consent policy version, which makes every existing user see the consent details again. Before the first release the policy version stays at 1, so the rewording of the stored-data text above does not bump it; the rule applies from release.

## 6. Edge cases and rules to preserve

1. Revoking consent while a sync runs cancels the sync cleanly. Data written before the cancel is kept and consistent.
2. Re-granting consent does not start a sync. It shows the "Sync now" prompt.
3. Closing the app after Grant but before source setup completes resumes at source setup on the next launch (section 3.1).
4. "Not now" never changes consent state or stored data.

## 7. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run (`npx vitest run`: 51 files, 456 tests passing; `npx playwright test` after `npm run build`: 22 e2e tests passing).

| Criterion | Status | Evidence |
|---|---|---|
| Settings is reachable with consent Not granted, Granted, Revoked and Outdated. | Met | `Settings.test.tsx` "Settings in every consent state > is reachable when {not_granted,granted,revoked,outdated}"; `consent-flow.spec.ts` first run and revoke. Code: `Shell.tsx` routing (Settings pages never gated). |
| Every other page shows the non-dismissible consent pop-up without consent. | Met | `ConsentModal.test.tsx` "shows the details and has no way to dismiss it" (no Close; Esc and backdrop click ignored), "Overview shows the pop-up when {status}", "a no_consent dashboard result ... shows the pop-up"; `Shell.test.tsx` "lists exactly the settings pages beside Overview"; `launch.spec.ts` "fresh start shows the consent modal"; `a11y-keyboard.spec.ts`. Code: `ConsentModal.tsx`, `Shell.tsx`. |
| First-time Grant leads to source setup, then one sync. Returning Grant skips setup and shows a "Sync now" prompt without syncing. | Met | `SourceSetup.test.tsx` (setup after Grant; Continue calls completeSetup once; returning user skips and starts no sync; policy bump never shows setup; Sync now prompt after re-grant); `ipc-consent.test.ts` "grant does not start a runner", "re-grant after revoke flags the prompt only when sources exist"; `ipc-sources.test.ts` "saves the source and starts exactly once", "refuses when sources already exist"; `consent-flow.spec.ts` tests 1 and 3. Code: `domains/settings/consent.ts:grantConsent`, `domains/sources/operations.ts:completeSourceSetup`. |
| Revoke stops sync, deletes nothing, and hides data until re-grant. | Met | `ipc-consent.test.ts` "revoke cancels a running runner, sets revoked and deletes nothing"; `import-runner.test.ts` "sets the cancel flag when consent is revoked mid-run"; `consent-flow.spec.ts` "revoke hides data, deletes nothing..." (row counts unchanged, Overview shows no figures). Gating: `dashboard.test.ts` (all non-granted states return `no_consent`), `ipc-retention.test.ts` "data:summary is gated", `ipc-sources.test.ts` "sources:list refuses without consent". Code: `domains/dashboard/dashboard.ts:15`, `domains/retention/operations.ts:33`, `domains/sources/operations.ts:45`. |
| Consent details list titles and full working-directory paths and state that data is local only. | Met | `ConsentModal.test.tsx` asserts "session titles", "full working-directory paths", "On this device only". Code: `ConsentModal.tsx`. |

### Added criteria

Criterion 2 above now reads "the pop-up at launch, then the inline blocked state after Not now" (sections 3 and 3.2). The criteria below were added with the first-run UX changes.

| Criterion | Status | Evidence |
|---|---|---|
| The pop-up has a visible "Not now" that closes it in place, and "Quit app" on first run only. It lists what still works without consent. | Met | `ConsentModal.test.tsx` "offers Not now, Quit app (first run only)...", "Quit app is offered on the first run only", "revoked and outdated pop-ups have no Quit app"; `ipc-consent.test.ts` "app:quit"; `consent-flow.spec.ts` test 1. Code: `ConsentModal.tsx`, `domains/settings/consent.ts:quitBeforeConsent`. |
| The first-run flow shows a step indicator, tells the user what the first sync will do, and resumes at source setup if the app was closed after Grant. | Met | `SourceSetup.test.tsx` "shows Step 1 of 2...", "launch with consent granted and no sources resumes at source setup"; `consent-flow.spec.ts` test 1. Code: `Shell.tsx` (launch check), `SourceSetupStep.tsx`. |
| After "Not now", gated pages show an inline blocked state with a Grant action, and the pop-up is not re-shown until the next launch. | Met | `ConsentModal.test.tsx` "Not now closes the pop-up in place...", "the pop-up is not re-shown after navigating away and back"; `consent-flow.spec.ts` test 1. Code: `Shell.tsx`, `ConsentProvider.tsx` (`notNow`). |
| While Revoked, Settings shows stored session count and size with a "Delete it now" shortcut, and no per-session data. | Met | `DataPrivacy.test.tsx` "when revoked shows only the session count and size..."; `ipc-retention.test.ts` "is allowed when granted or revoked..."; `consent-flow.spec.ts` revoke test. Code: `StoredData.tsx`, `domains/retention/operations.ts:summarizeStoredData`. |
| After Re-grant, a confirmation is shown and the "Sync now" prompt shows the last sync age with a one-click sync. | Met | `SourceSetup.test.tsx` "a re-grant shows a confirmation and the last-sync age on the prompt"; `consent-flow.spec.ts` re-grant test. Code: `ConsentProvider.tsx` (`regranted`), `SourcesSync.tsx`. |

### Findings (not fixed)

- `import:status` and `diagnostics:info` return only run state, counts and versions. No channel returns titles, paths or per-session figures while consent is revoked (`dashboard:get`, `data:summary` and `sources:list` are all gated).
- `data:summary` is allowed while consent is Revoked (not for Not granted or Outdated) so Settings can show what is still stored. It returns aggregates only: session and message counts, database size, activity date range.
- `retention:preview` and `retention:save` are not consent-gated and return aggregate session counts while revoked. This is intended (see [Retention_Spec.md](Retention_Spec.md)), but it is a channel that exposes session-derived data when revoked. `ipc-retention.test.ts` "works when consent is revoked" asserts it as intended.
- Source add, remove and default have no main-process consent check; gating is in the renderer only. See [Sources_Spec.md](Sources_Spec.md).

### Manual checks

- VoiceOver reading order and labels for the consent pop-up and the typed-confirmation dialogs (only automated keyboard and focus-trap tests exist).
