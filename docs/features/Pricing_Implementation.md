# Pricing: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#9-source-map). The spec ([Pricing_Spec.md](Pricing_Spec.md)) states intent; where the code differs, the code is described. How cost is calculated and stored: [Derived_Cost_Implementation.md](Derived_Cost_Implementation.md).

## 1. Summary

- The Pricing page (Setup & control, after Sources & sync) shows the default price list, lets the user save custom rates per model, detects models without an exact price, and recalculates stored costs.
- Custom rates live in `settings.json` under `pricing.overrides`. Only the five token rates can be overridden.
- Costs are out of date when the hash of the effective prices differs from `pricing.appliedHash`. The hash covers only fields that affect price (rates, long-context and fast multipliers, families, web search fee, data-residency multipliers), so a new `asOf`, source or label alone does not make costs out of date. The Pricing page shows the banner with Recalculate costs; the Overview shows a short out-of-date banner (`DashboardData.costsStale`, set in `domains/dashboard/dashboard.ts`) whose action opens the Pricing page.
- Override keys and detected model ids are normalised (`normalizeModelId`: case, `[1m]` tag, date suffix), the same form price matching uses. See [Derived_Cost_Implementation.md](Derived_Cost_Implementation.md) section 3.3.
- Recalculation is a `reprice` job on the import worker. It shares the import lock with sync.
- The renderer never calculates money. It shows rates and counts returned by main.

## 2. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Main | `src/main/domains/pricing/service.ts` `createPricingService` | Rows, rules, `costState`, `setRates` validation (the renderer is not trusted), `resetModel`, `resetAll`. |
| Main | `src/main/domains/pricing/bundled.ts` | Bundled list loader and `pricingHash`. |
| Main | `src/main/domains/pricing/operations.ts` | Handlers: consent gate, detected models, recalculate start. |
| Main | `src/main/ipc/index.ts` | Registers the five channels: `assertTrusted`, then `withDb(isResetting, ...)` (not on reset channels). Logs `pricing.recalculate` with the result code. |
| Main | `src/main/domains/settings/settings-store.ts` | `pricing: { overrides, appliedHash, lastRecalculatedAt }`, `setOverride`, `removeOverride`, `clearOverrides`, `setAppliedHash`, `clearAppliedHash`. `getPricingSettings().overrides` is a sanitised view: invalid entries are left out and logged `pricing.override_invalid`. The file keeps `pricing.overrides` exactly as stored. Unrelated writes copy it through, and only the three override setters change it. |
| Main | `src/main/worker/runner.ts` `startRecalculate` | Consent, busy and reset checks, snapshot, spawn the `reprice` worker, progress, persist the hash. |
| Worker | `src/main/worker/import-worker.ts` | Runs `repriceAll`, posts `reprice_progress` and `reprice_done`. |
| Preload / renderer client | `src/preload/index.ts`, `src/renderer/src/data/ipc.ts` | `ipc.pricing.get/setRates/resetModel/resetAll/recalculate`. |
| Renderer | `features/settings/pricing/Pricing.tsx` | Fetch, state, layout, reset dialogs. |
| Renderer | `PriceTable.tsx`, `PriceEditor.tsx`, `PricingRules.tsx`, `DetectedModels.tsx`, `RecalculateBanner.tsx`, `rates.ts` | Table, editor and validation, read-only rules, detected models, banner and progress, formatting. |
| Renderer | `app/nav.ts`, `app/Shell.tsx` | Route `pricing`. Sync now is disabled while a recalculation runs. |

## 3. Flows

### 3.1 Edit, stale, recalculate

```mermaid
flowchart TD
    E["Save / reset"] --> S["settings.pricing.overrides"]
    S --> H["effective hash differs from appliedHash"]
    H --> G["pricing:get reports costState 'stale'"]
    G --> B["Banner + Recalculate costs"]
    B --> R["pricing:recalculate"]
    R --> J["runner.startRecalculate: snapshot prices + hash"]
    J --> W["worker: repriceAll"]
    W -->|"done"| A["setAppliedHash(snapshot hash, time)"]
    W -->|"cancelled / error"| K["hash kept; banner stays"]
```

- **Save or reset never recalculates.** It only changes `overrides`, so the hash differs.
- `costState` (hash = `pricingHash`, `sha256:` of `canonicalPricingJson`, price-affecting fields only): `current` if the bundled list failed to load; `current` if `appliedHash` is null and no `api_messages` exist; otherwise `stale` exactly when the effective hash differs from `appliedHash`.
- Usage imported while stale is priced at the new rates. `appliedHash` is written by an import only when it is null.
- Recalculation uses the snapshot taken when it started. If prices change during the run, the hashes differ again and the banner returns.
- On `reprice_done` with `cancelled: false`, main writes the snapshot's hash and `lastRecalculatedAt`. A cancelled run reports `cancelled` and leaves the previous applied hash.
- A worker error or exit finishes the job as `error`; the page shows a short error and the button works again.

### 3.2 Validation (`setRates`)

| Check | Result |
|---|---|
| `modelId` not a non-empty string | `unknown_model` on `modelId` |
| `rates` not an object | `required` on `rates` |
| Non-bundled model that is not detected (and has no existing custom price) | `unknown_model` |
| Key outside the five rates | `unknown_field` |
| Not a finite number | `invalid_number` |
| Below 0 | `negative` |
| More than 4 decimal places | `too_many_decimals` |
| Non-bundled model missing any of the five | `required` on that key |
| Bundled model with no rate given | `required` on `rates` |

- A save **replaces** that model's custom rates. Omitted fields return to the default. The editor sends only the rates that differ from the default, and calls `resetModel` when none differ.
- A bundled model needs any subset of the five rates. A non-bundled model needs all five, and has no long-context or fast multiplier.
- Detected ids are readable only with consent. Without it only bundled models and models that already have a custom price can be saved.

### 3.3 Detected models

`detectedModels` groups `api_messages` rows with `cost_status` `unpriced` or `fallback` by model, status and `priced_model`, sums request counts and sorts by count. Models with a custom price are excluded, so they appear in `models` instead. `pricing:get` returns `detected: null` without consent.

### 3.4 Non-bundled custom models

`effectivePricing` adds a full entry for each non-bundled override. It takes part in exact matching first, then in longest-prefix matching with the bundled models, then family. The `label` is the model id.

## 4. IPC contract

| Channel | Input | Result | Consent |
|---|---|---|---|
| `pricing:get` | none | `PricingGetResult`: `loadError`, `asOf`, `sourceUrl`, `models: PricingRow[]`, `rules`, `detected` (or `null`), `costState`, `recalc` (`{ running, sessionsDone, sessionsTotal }` or `null`), `lastRecalculatedAt` | Not required. `detected` needs it. |
| `pricing:setRates` | `{ modelId, rates: Partial<PricingTokenRates> }` | `{ ok: true }` or `{ ok: false, errors: { field, code }[] }` | Not required (see 3.2). |
| `pricing:resetModel` | `{ modelId }` | `{ ok: boolean }` | Not required. |
| `pricing:resetAll` | none | `{ ok: true }` | Not required. |
| `pricing:recalculate` | none | `{ ok: true }` or `{ ok: false, code }`, code one of `no_consent`, `not_stale`, `busy`, `resetting`, `no_pricing` | **Required, checked in main.** |

- `PricingRow`: `modelId`, `label`, `family`, `defaults` (`null` for a non-bundled model), `custom` (`null` when none), `effective`, `bundled`.
- `PricingRules`: per-model long-context and fast multipliers, `webSearchPerRequest`, `inferenceGeoMultiplier`. Read-only.
- Recalculation progress also appears in `import:status` (`job: 'recalculate'`, `recalc`).
- Rates cross IPC as numbers in dollars per million tokens.

## 5. Consent gating

| Feature | Without consent |
|---|---|
| Table, rules, edit, reset | Work. |
| Detected models | Hidden (`detected: null`, and not accepted by `setRates` unless already custom). |
| Recalculate | Refused in main with `no_consent`; the button is disabled with "Grant consent in Data & privacy to recalculate". |
| Running recalculation | Cancelled if consent is revoked while it runs. |

Consent is `granted` only (revoked or outdated count as no consent).

## 6. Failure paths

| Case | Behaviour |
|---|---|
| Price list cannot load | `pricing:get` returns `loadError`, empty `models`, `rules: null`. The page shows an error with Try again. Costs are unavailable, never $0. `recalculate` returns `no_pricing`. Custom prices are not used but stay in `settings.json`, and apply again once the list loads. |
| Invalid override in `settings.json` | Ignored (left out of the sanitised view), logged `pricing.override_invalid`. The model shows as Default. The entry stays in the file until Reset to default for that model or Reset all removes it. |
| Recalculate during a sync, or sync during recalculate | `busy` / `already_running`. The page disables the button while a sync runs. |
| Database reset in progress | `withDb` rejects `get`, `setRates`, `recalculate`; runner returns `resetting`. |
| Recalculation fails | Short error on the page; button usable again; each session is all old or all new. |
| Recalculation cancelled | Status `cancelled`; hash unchanged; banner stays. |
| Price source link | Plain text; the app denies new windows. |

## 7. Differences from the spec

- The price source is shown as text, not a link.
- Without consent, a model that already has a custom price can still be edited, though other detected models cannot be added.

## 8. Not implemented

- Only Claude prices. The page states that other providers are planned.
- No effective dates or per-date prices.
- A `settings.json` that exists but cannot be read still falls back to defaults, and the next write saves those defaults, custom prices included ([Architecture_Code_Review_2026-11-17.md](../reviews/Architecture_Code_Review_2026-11-17.md) H1, open). Only the sanitising of a readable file is safe.
- Multipliers, the search fee and the data-residency multiplier cannot be edited.
- `resources/pricing.json` rates come from the Claude API reference cached 2026-10-06. They must be checked against claude.com/pricing before release. `inferenceGeoMultiplier` is empty and Opus 4.8 has no fast multiplier because no verified figure exists.

## 9. Source map

| Concern | File |
|---|---|
| Price list | `resources/pricing.json` |
| Pure logic | `src/shared/pricing.ts` |
| Loader, hash, service | `src/main/domains/pricing/bundled.ts`, `service.ts` |
| Handlers | `src/main/domains/pricing/operations.ts`, registration in `src/main/ipc/index.ts` |
| Channels and types | `src/shared/contract/pricing.ts` (`pricing*`, `PricingGetResult`, `PricingRow`, `PricingRules`, `DetectedModel`, `PricingRecalculateResult`) |
| Settings | `src/main/domains/settings/settings-store.ts` |
| Runner, worker | `src/main/worker/runner.ts` (`startRecalculate`), `src/main/worker/import-worker.ts`, `messages.ts`, `src/analysis-engine/reprice.ts` |
| Wiring | `src/main/app/index.ts` (`getPricing`, `onPricedImport`, `onRecalculated`, `onDeleted`) |
| Renderer | `src/renderer/src/features/settings/pricing/`, `src/renderer/src/app/nav.ts`, `Shell.tsx` |
| Tests, main | `tests/backend/domains/pricing/` (`pricing`, `load`, `applied-hash`), `tests/backend/domains/pricing/operations.test.ts`, `tests/backend/worker/runner.test.ts` (recalculate), `tests/backend/analysis-engine/reprice.test.ts`, `tests/backend/integration/import-worker.test.ts`, `tests/backend/domains/settings/settings-store.test.ts`, `settings-store-bundle-failure.test.ts` |
| Tests, renderer | `tests/frontend/features/settings/pricing/Pricing.test.tsx` |
| Tests, end to end | `tests/e2e/data/pricing.spec.ts` |

## 10. Rules for changing it

1. Keep `setRates` validation in main (`service.ts`). Mirror any change in `rates.ts`.
2. Keep the consent check for `pricing:recalculate` in main.
3. Saving or resetting must never start a recalculation.
4. Recalculation must use the snapshot taken at start and write that snapshot's hash.
5. Keep overrides in `settings.json`, never in the database. Delete database clears `appliedHash` and keeps overrides.
6. Never write overrides from the sanitised view. Only `setOverride`, `removeOverride` and `clearOverrides` change `pricing.overrides` on disk.
7. When a new field changes `priceMessage`'s result, add it to `canonicalPricingJson`, or costs will not be marked out of date when it changes.
8. If the shape of `PricingGetResult` or a result type changes, update `contract/pricing.ts`, the handler, the preload bridge, `data/ipc.ts` and the tests together.
9. Never show a path or message content on this page.
10. Update the acceptance table in [Pricing_Spec.md](Pricing_Spec.md) and run `graphify update .`.
