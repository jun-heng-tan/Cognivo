# Consent: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#9-source-map). Where the product spec ([Consent_Spec.md](Consent_Spec.md)) and the code could differ, the code is described. Behaviour not found in code is listed under [Not implemented / non-behaviours](#8-not-implemented--non-behaviours).

## 1. Summary

- Consent is a single value stored in `settings.json` in the user-data dir, owned by the **main process**. The renderer only mirrors it.
- There are four visible states: `not_granted`, `granted`, `revoked`, `outdated`. Only `granted` allows reading history, syncing, or showing stored data.
- **Granting never starts a sync.** The one exception is the first-run source setup step, which saves a source and starts exactly one sync.
- **Revoking never deletes data.** It flips the state, cancels any running sync, and hides data.
- Consent is enforced in two places: the renderer hides or gates UI, and main refuses requests with a typed `no_consent` result. Main is the authority.

## 2. State model

### 2.1 Stored vs. derived

Stored (`settings.consent`, `src/main/domains/settings/settings-store.ts`):

| Field | Type | Notes |
|---|---|---|
| `status` | `'not_granted' \| 'granted' \| 'revoked'` | `outdated` is never stored |
| `grantedAt` | ISO string or `null` | set on grant, `null` on revoke |
| `policyVersion` | number | version at the time of the last grant/revoke |

Derived (`consentState()`), returned to the renderer as `ConsentState` (`src/shared/contract/consent.ts`):

```
status = (stored.status === 'granted' && stored.policyVersion < CONSENT_POLICY_VERSION)
           ? 'outdated' : stored.status
```

`CONSENT_POLICY_VERSION` is `1` (`settings-store.ts`). Bumping it makes every existing `granted` user `outdated`. `currentPolicyVersion` is returned alongside `policyVersion`.

### 2.2 Defaults and fallbacks

- No `settings.json` (ENOENT): defaults, `not_granted`, no warning logged.
- Other read errors: defaults, logs `settings.read_failed` with an error code.
- Unparseable JSON, non-object, or an invalid `consent` block (including the old shape with `consent.granted` and no `consent.status`): whole file falls back to defaults. There is no migration, so such a user is treated as `not_granted`.
- Writes are atomic (temp file then rename).

### 2.3 State machine

```mermaid
stateDiagram-v2
    [*] --> not_granted: no valid settings.json
    not_granted --> granted: grant
    granted --> revoked: revoke
    revoked --> granted: grant (re-grant)
    granted --> outdated: CONSENT_POLICY_VERSION bumped (derived on read)
    outdated --> granted: grant (re-consent)
    outdated --> revoked: revoke (main allows it; no UI offers it, see 8)
    note right of outdated
        Never stored. stored.status is still 'granted'
        with an older policyVersion.
    end note
```

What each state allows (code-verified):

| Capability | granted | not_granted | revoked | outdated |
|---|---|---|---|---|
| `import:start` / startup sync (`consentOk()`) | yes | no (`no_consent`) | no | no |
| `dashboard:get` | yes | `no_consent` | `no_consent` | `no_consent` |
| `sources:list` | yes | `no_consent` | `no_consent` | `no_consent` |
| `sources:completeSetup` | yes | `no_consent` | `no_consent` | `no_consent` |
| `data:summary` | yes | `no_consent` | yes (aggregates only, for the Revoked notice) | `no_consent` |
| Settings pages reachable | yes | yes | yes | yes |
| Diagnostics, Delete database, Retention | yes | yes | yes | yes |

## 3. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Main | `SettingsStore` | Persist and derive consent state. `grantConsent`, `revokeConsent`, `getConsentState`. |
| Main | `src/main/domains/settings/consent.ts` | Pure handlers: `getConsent/Grant/Revoke`. |
| Main | `src/main/ipc/index.ts` | Registers `consent:get`, `consent:grant`, `consent:revoke` (each `assertTrusted`, logs the status code only). |
| Main | `worker/runner.ts` | `consentOk()` gate on `start()`, and on every progress message while running. |
| Main | `ipc/{dashboard,sources,retention}.ts` | Return `no_consent` when not granted (see 2.3 table). |
| Preload | `src/preload/index.ts` | Exposes `consent.get/grant/revoke`. |
| Renderer | `ConsentProvider` | Single owner of `ConsentState`. Exposes `state`, `granted`, `refresh`, `grant`, `finishGrant`, `revoke`, `requestGrant`. Renders the dismissible modal when `requestGrant()` was called. |
| Renderer | `ConsentModal` | The one consent pop-up. Two forms (see 4). |
| Renderer | `SourceSetupStep` | Step 2 of the pop-up for first-time users. |
| Renderer | `ConsentDetails` | Shared "what is read / stored / where / how to control" table. |
| Renderer | `ConsentNotice` | Caution banner on Settings pages when not granted. |
| Renderer | `Shell.tsx` | Mounts `ConsentProvider`, gates Overview, shows the non-dismissible modal. |
| Renderer | `DataPrivacy.tsx` | Consent panel: state, grant date, policy version, Revoke / Grant / Re-grant. |

## 4. The consent pop-up

`ConsentModal` is the only consent UI for granting. Title: "Before Cognivo reads anything". It renders `ConsentDetails` and a footer.

| Form | Opened by | Dismissible | Footer buttons |
|---|---|---|---|
| **Non-dismissible** (gate) | `Shell` on Overview when `state` is known, not granted, and the user has not chosen `Not now` this session | No: no close button, Esc and outside click do nothing | `Quit app` (first run only), `Not now`, `Grant consent` |
| **Dismissible** | `requestGrant()` from `ConsentNotice` or `DataPrivacy` (`ConsentProvider` renders it) | Yes (`onCancel`) | `Cancel`, `Grant consent` |

Both forms disable buttons while `busy`.

Behaviour added with the first-run UX changes:

- **Not now** (`ConsentProvider.dismissLaunchPrompt`) sets a session-only `notNow` flag and closes the pop-up in place. It does not navigate and saves nothing. Overview then renders an inline blocked state (the shared `ConsentNotice` banner: `Grant consent`, which calls `requestGrant`, and an `Open Data & privacy` link shown by its `showMoreInfo` flag). The pop-up returns only on the next launch without consent.
- **Quit app** is passed only when `status === 'not_granted'` and `grantedAt === null`. It calls `app:quit` (`quitBeforeConsent` in `domains/settings/consent.ts`), which main refuses unless consent has never been given, and then runs `app.quit()` so the normal shutdown runs.
- **Step indicator:** `Step 1 of 2 · Consent` on the first-run pop-up, `Step 2 of 2 · Choose your Claude folder` on setup. The setup hint says choosing Continue starts reading history, which may take a few minutes. While the first sync runs (`running` and no `lastSyncedAt`), Overview shows "Reading your history now..." and the sync continues if the user leaves the page.
- **Resume:** once, when the consent state first loads at launch, `Shell` calls `sources:list`. If consent is `granted` and there are zero sources, it opens the setup step directly (`ConsentModal initialStep="setup"`). This is not done after a Grant from the pop-up, so a policy re-consent never shows setup.
- **Re-grant:** `finishGrant` on a state that already had `grantedAt` sets `regranted`, and Shell shows "Consent restored. Your data is visible again." until dismissed. The Sources & sync prompt reads "Sync now to read your history. Last synced <age>." (or "Never synced.") with a `Sync now` button.
- **Revoked notice:** `StoredData` requests `data:summary` when Revoked and shows only the session count and size, with `Delete it now`, which opens the Delete database confirmation (`DeleteDatabase openRequest`).

### 4.1 Grant button logic

```mermaid
flowchart TD
    A[Click Grant consent] --> B[busy = true, clear error]
    B --> C["onGrant() => ipc consent.grant"]
    C -->|rejects| E["Show inline error:<br/>'We could not save your choice. Choose Grant consent to try again.'<br/>busy = false, modal stays"]
    C -->|resolves| D{needsSetup?}
    D -->|"skipSetup = true<br/>(status was 'outdated')"| F[onFinish]
    D -->|"sources.list throws or ok=false"| F
    D -->|"sources.list ok and 0 sources"| G[Step 2: SourceSetupStep]
    D -->|"sources.list ok and 1+ sources"| F
    F --> H["finishGrant: publish granted state,<br/>close dialog"]
```

Key points:

- `ConsentProvider.grant()` calls main, and rejects (after publishing the returned state) if the returned status is not `granted`. On success it **holds** the new state in a ref; the visible state does not change until `finishGrant()`. This lets the pop-up continue to step 2 without the Overview flashing in behind it.
- `needsSetup()` returns `false` on any error ("do not block the user"); the Overview then points to Sources & sync.
- Note `ok === false` from `sources.list` also gives `false`.

## 5. Scenarios

Each scenario states the trigger, the path, and the resulting persisted/visible state.

### 5.1 First launch (never consented, no sources)

Startup:

```mermaid
sequenceDiagram
    participant M as Main (index.ts)
    participant S as SettingsStore
    participant R as ImportRunner
    participant W as Renderer (Shell)
    M->>S: createSettingsStore(userData/settings.json)
    Note over S: file missing => defaults (not_granted)
    M->>R: runner.start()
    R->>S: getConsentState()
    S-->>R: not_granted
    R-->>M: {started:false, reason:'no_consent'}
    M->>W: createWindow()
    W->>M: consent:get
    M-->>W: not_granted
    W->>W: Overview shows non-dismissible ConsentModal, Dashboard not mounted
```

Then the user flow:

```mermaid
flowchart TD
    A[App opens on Overview] --> B["consent:get => not_granted"]
    B --> C["Non-dismissible ConsentModal<br/>+ text 'Your usage is hidden until consent is granted.'"]
    C -->|Esc / outside click| C
    C -->|Open settings| S["Route = Data & privacy<br/>(modal gone, ConsentNotice shown)"]
    C -->|Grant consent| D["consent:grant<br/>stored status=granted, grantedAt=now, policyVersion=1"]
    D --> E["sources.list: 0 sources"]
    E --> F["SourceSetupStep<br/>'Where is your Claude history?' (Step 2 of 2)<br/>non-dismissible"]
    F --> G["Path prefilled from sources.default()<br/>(CLAUDE_CONFIG_DIR, else ~/.claude)"]
    G -->|Continue| H["sources.completeSetup(path)"]
    H -->|"ok or code already_setup"| I["finishGrant: state = granted, modal closes"]
    H -->|"other failure code"| J["Inline error, stays on step 2, Continue to retry"]
    I --> K["Dashboard mounts; one sync started by completeSetup"]
```

Facts:

- No sync starts at the moment of Grant (e2e asserts `syncStartCount == 0` after Grant, step 2 visible).
- `completeSetup` (`sources.ts`): requires `granted`, requires zero saved sources, validates the path (error-level validation fails), saves one source with a new id and `lastSyncedAt: null`, sets `sourcesChangedSinceSync = false`, then calls `runner.start()`. Exactly one sync starts (e2e: `syncStartCount == 1`).
- `Continue` is disabled while `busy` or while `canAdd(validation)` is false. An empty default is allowed (warning "No history found", per `SourceSetup.test.tsx`).
- Step 2 has no dismiss path. Browse failures show "The folder picker could not be opened. Type the path instead."
- `completeSetup` result handling in the UI: `invalid_input` or `no_consent` => "Setup could not be saved. Check the folder and choose Continue to try again."; other validation codes => `messageFor(code)`; thrown error => "Setup could not be saved. Nothing was changed. Choose Continue to try again."
- If the app is closed between Grant and Continue: stored consent is already `granted` with zero sources. Next launch: see 5.5.

### 5.2 Subsequent launch, consent granted

```mermaid
flowchart TD
    A[App starts] --> B["settings: granted, policyVersion = current"]
    B --> C["main: runner.start()"]
    C --> D{sources saved?}
    D -->|yes| E["Startup sync runs automatically"]
    D -->|no| F["start refused: no_sources (state set to IDLE)"]
    A --> G["Renderer: consent:get => granted"]
    G --> H["No modal; Dashboard mounts; useImportRun.refresh()"]
```

- No consent UI appears (e2e: `restart skips consent`, and the seeded-settings test with no modal).
- A sync runs on every app start while granted and sources exist (`SourcesSync.tsx` copy: "A sync runs automatically on every app start while consent is granted").
- Granted but no sources: no sync; Overview shows the `no_sources` start problem with an "Open Sources & sync" button (only shown when a start is attempted and returns `no_sources`).

### 5.3 Consent denied / never granted in this session

There is no "deny" action or stored "denied" state. Declining means not clicking Grant, which leaves status `not_granted` (or whatever it was).

```mermaid
flowchart TD
    A["Status not_granted / revoked / outdated"] --> B{Route}
    B -->|Overview| C["Non-dismissible ConsentModal.<br/>Dashboard not mounted; dashboard:get not called."]
    B -->|"Data & privacy / Sources & sync / Diagnostics"| D["ConsentNotice banner + page content, no modal"]
    C -->|Open settings| D
    D -->|"Grant / Re-grant consent button"| E["requestGrant: dismissible ConsentModal"]
    E -->|Cancel| D
    E -->|Grant consent| F["Grant flow (section 4.1)"]
```

While not granted:

- Main reads nothing: the startup sync is refused (`no_consent`), `import:start` is refused, and history-reading IPC returns `no_consent` (2.3).
- Overview text: "Your usage is hidden until consent is granted."
- Data & privacy: `StoredData` is not requested ("Hidden until consent is granted."); `ConsentNotice` copy depends on state (5.4, 5.6).
- Sources & sync: sources are not listed ("Sources and syncing are unavailable until consent is granted. Your saved sources are kept.").
- Still available in any state: Diagnostics, Delete database, Retention (see 6).

### 5.4 Revoke

Trigger: Data & privacy > "Revoke consent" (only rendered when status is `granted`).

```mermaid
sequenceDiagram
    participant U as User
    participant D as DataPrivacy
    participant P as ConsentProvider
    participant M as Main consent:revoke
    participant S as SettingsStore
    participant R as ImportRunner
    U->>D: Revoke consent
    D->>U: ConfirmDialog 'Revoke consent?' (stops syncing, nothing deleted, data hidden)
    U->>D: Confirm
    D->>P: revoke()
    P->>M: consent:revoke
    M->>S: revokeConsent() => status=revoked, grantedAt=null
    M->>R: cancel()
    M-->>P: ConsentState(revoked)
    P->>P: setState(revoked)
    D->>U: Dialog closes; State shows 'Revoked'
```

- Failure: if `revoke()` throws, the confirm dialog stays open with "Consent could not be revoked. Nothing was changed. Try again."
- Stored data, sources, retention setting and logs are untouched (e2e compares row counts before/after).
- A running sync is cancelled by `runner.cancel()`. Separately the runner checks `consentOk()` on every progress message and cancels if consent is no longer `granted`.
- After revoke, Overview shows the non-dismissible modal and the hidden-usage text; Settings pages remain reachable with `ConsentNotice`: "Consent was revoked. Your stored data and settings are kept, but hidden until you grant consent again. Syncing is stopped." The notice button reads "Re-grant consent".
- Revoke handler: `grantedAt` becomes `null`; `policyVersion` is set to the current version.

### 5.5 Re-grant after revoke (returning user, sources exist)

```mermaid
flowchart TD
    A["status = revoked, sources exist"] --> B["Overview modal or Settings 'Re-grant consent'"]
    B --> C["consent:grant<br/>(grantConsent: previous = revoked)"]
    C --> D{"previous is revoked or outdated<br/>AND sources.length > 0?"}
    D -->|yes| E["setSourcesChangedSinceSync(true)"]
    D -->|no| F[leave flag alone]
    E --> G["needsSetup: sources exist => false"]
    F --> G
    G --> H["finishGrant: modal closes, data visible again"]
    H --> I["Sources & sync shows 'Sync now to read your history.'"]
    I -->|Sync now| J["One sync; flag cleared on completion"]
```

- **No sync starts and no setup step appears** (unit + e2e + `SourceSetup.test.tsx`).
- `Shell` calls `run.refresh()` whenever `consent.granted` becomes true, to pick up main's state without starting a sync.
- Re-granting when stored sources are empty (revoked with zero sources): `needsSetup()` is true, so the setup step (5.1 step 2) is shown. This follows from `needsSetup` checking only `sources.length === 0` and `skipSetup`.
- Edge: the first-ever grant (previous `not_granted`) does not set the changed-since-sync flag.
- The retention banner copy differs when not granted: "Sessions inside the new period come back on the first sync after consent is granted."

### 5.6 Policy version bump (`outdated`)

Precondition: stored `granted` with `policyVersion < CONSENT_POLICY_VERSION`.

```mermaid
flowchart TD
    A["App start with old policyVersion"] --> B["consentState() => status 'outdated'"]
    B --> C["runner.start() refused: consentOk() needs 'granted'"]
    B --> D["Overview: non-dismissible modal with skipSetup = true"]
    D -->|Grant consent| E["consent:grant<br/>policyVersion = current, grantedAt = now"]
    E --> F["grantConsent: previous outdated + sources exist => Sync now prompt"]
    F --> G["needsSetup() = false (skipSetup), onFinish"]
    G --> H["Modal closes; no sync started"]
```

- Never shows source setup, even with zero sources (`SourceSetup.test.tsx`: "policy-bump re-consent never shows setup").
- `ConsentNotice` copy: "The consent policy has changed. Review what is read and stored, then consent again. Until then, Cognivo is treated as not granted."
- Data & privacy shows state "Outdated" and "Policy version: N (current: M)".
- The dismissible variant (from Settings) also gets `skipSetup` when `state.status === 'outdated'`.

### 5.7 Granting from Settings (dismissible form)

- Data & privacy shows `Grant consent` (when `not_granted`) or `Re-grant consent` (`revoked` or `outdated`); `ConsentNotice` shows the same button on every Settings page when not granted.
- Opens the dismissible `ConsentModal` via `requestGrant()`. `Cancel` closes it without changing state.
- On Grant it follows 4.1: first-time users with zero sources get step 2, others finish directly.

### 5.8 Dashboard defensive path

If consent was revoked from outside the renderer's knowledge, `dashboard:get` returns `{ ok: false, error: 'no_consent' }`; `useDashboard` sets `noConsent`; `Dashboard` calls `onNoConsent` which calls `consent.refresh()`, so the real state is re-read and the modal appears. Unit test: "a no_consent dashboard result refreshes consent and shows the pop-up".

### 5.9 Consent read failure (fail closed)

If `consent:get` rejects, the renderer sets a local `UNKNOWN` state (`not_granted`, `policyVersion: 0`, `currentPolicyVersion: 1`) and therefore shows the gate modal. Until the first read resolves, `state` is `null`: `granted` is `false`, and neither the Dashboard nor the modal renders (`consent.state && !consent.granted`), so the Overview shows nothing consent-related for that moment.

### 5.10 Consent interactions with other features

| Feature | Behaviour with consent |
|---|---|
| Delete database | Available in every state. Keeps consent, sources, retention and logs. App relaunches. If `granted`, the startup sync re-imports (dialog says so); otherwise nothing is re-imported until granted. |
| Retention save | Not consent-gated. When not granted, saving a shorter period deletes immediately, nothing enforces it automatically, and it shapes the next sync. |
| Recovery (DB failed to open) | `registerRecoveryIpc` still registers `consent:get` and the other common handlers, but not `consent:grant` / `consent:revoke`, which are registered only in the normal boot path. Recovery reset keeps consent. |
| Diagnostics | Always available. |

## 6. Enforcement matrix

| Boundary | Check | On failure |
|---|---|---|
| `ImportRunner.start()` | `consentOk()` (status must be `granted`; throw => false) | `{started:false, reason:'no_consent'}` |
| Runner, each progress message | `consentOk()` | `cancel()` |
| `dashboard:get` | `getConsentState().status === 'granted'` | `{ok:false, error:'no_consent'}` |
| `sources:list` | same | `{ok:false, error:'no_consent'}` |
| `sources:completeSetup` | same, plus zero sources | `no_consent` / `already_setup` |
| `data:summary` | status must be `granted` or `revoked` | `{ok:false, error:'no_consent'}` |
| Renderer Overview | `consent.granted` | modal and hidden text |
| Renderer Sources, StoredData | `granted` | not requested; explanatory text |

Not consent-gated in main: `sources:add`, `sources:remove`, `sources:default`, `sources:browse`, retention get/preview/save, database delete, diagnostics. The renderer does not offer source add/remove while not granted.

## 7. IPC contract

| Channel | Returns | Side effects |
|---|---|---|
| `consent:get` | `ConsentState` | none |
| `consent:grant` | `ConsentState` | writes `granted`, `grantedAt`, current `policyVersion`; may set `sourcesChangedSinceSync = true` (5.5); never starts a sync |
| `consent:revoke` | `ConsentState` | writes `revoked`; `runner.cancel()` |

All three use `assertTrusted` and log only the status code. No consent channel returns paths or content.

## 8. Not implemented / non-behaviours

- No stored denied state. `Not now` is session-only and not saved.
- No pause-sync option; sync stops only on revoke (copy says so).
- No migration from the old settings shape; it resets to defaults.
- No in-app way found to revoke while `outdated` (the Revoke button renders only when `granted`).
- Granting is not undoable by the setup step; if the user quits at step 2, consent stays granted.
- Per-policy-version history is not stored, only the version at last grant/revoke.

## 9. Source map

| Topic | File |
|---|---|
| State, storage, derivation | `src/main/domains/settings/settings-store.ts` |
| Handlers | `src/main/domains/settings/consent.ts`, registration in `src/main/ipc/index.ts` |
| Startup sync | `src/main/app/index.ts` (`runner.start()`), `src/main/worker/runner.ts` |
| Gated handlers | `src/main/ipc/{dashboard,sources,retention}.ts` |
| Types and channels | `src/shared/contract/consent.ts`, `src/preload/index.ts` |
| Provider, modal, setup, notice, details | `src/renderer/src/features/consent/` |
| Shell gating | `src/renderer/src/app/Shell.tsx` |
| Settings UI | `src/renderer/src/features/settings/data-privacy/`, `.../sources-sync/SourcesSync.tsx` |
| Product intent | [Consent_Spec.md](Consent_Spec.md) |
| Tests | `tests/unit/ipc-consent.test.ts`, `src/renderer/src/features/consent/*.test.tsx`, `tests/e2e/consent-flow.spec.ts`, `tests/e2e/launch.spec.ts` |

## 10. Rules for changing this feature

1. Changing what is read or stored means editing `ConsentDetails` and bumping `CONSENT_POLICY_VERSION`.
2. Keep main authoritative: any new history-reading handler must check `getConsentState().status === 'granted'` and return a typed `no_consent`.
3. Grant must not start a sync, except the first-run `completeSetup` path.
4. Revoke must not delete data.
5. Update this document and the tests listed in section 9 together.
