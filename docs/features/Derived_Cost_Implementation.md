# Derived cost: implemented flow reference

Scope: what the code in this repo does today. Every statement is backed by a file listed in [Source map](#9-source-map). The spec ([Derived_Cost_Spec.md](Derived_Cost_Spec.md)) states intent; where the code differs, the code is described. Viewing and editing prices: [Pricing_Implementation.md](Pricing_Implementation.md). Review of this feature and what was fixed: [Derived_Cost_Review_2026-11-21.md](../reviews/Derived_Cost_Review_2026-11-21.md).

## 1. Summary

- Cost is computed per API response (`api_messages` row) by the pure function `priceMessage` in `src/shared/pricing.ts`, in whole micro-dollars, rounded once.
- The result is stored on the row: `priced_model`, `cost_status` (`priced`, `fallback`, `unpriced`, `incomplete`, or NULL = not priced yet) and `derived_cost_micro_usd` (NULL when unknown, never 0).
- `usage_rollup` (one row per UTC hour, session and normalised model) sums the cost of `priced` and `fallback` rows into `cost_micro_usd`, and counts `unpriced_count` and `incomplete_count` separately.
- Every Overview figure is read from `usage_rollup`. The renderer never calculates money; it only formats micro-dollars.
- Pricing runs in the import worker: after every sync (`recomputeStale`) for rows with `cost_status IS NULL`, and in a `reprice` job (`repriceAll`) that clears and re-prices everything, one transaction per session.
- `cost-state` records feed only `measured_api_duration_ms`, `measured_lines_added/removed` and `started_at`.

## 2. Components and responsibilities

| Layer | Piece | Role |
|---|---|---|
| Shared | `src/shared/pricing.ts` | Types, `validatePriceList`, `sanitizeOverrides` (keys normalised), `effectivePricing`, `resolvePrice`, `priceMessage`, `canonicalPricingJson`. Pure, JSON-safe. |
| Shared | `src/shared/model-id.ts` `normalizeModelId` | Trim, lower-case, strip a trailing `[xxx]` tag and a trailing `-YYYYMMDD`. Applied to requests, list ids, override keys, detected models and `usage_rollup.model_key`. |
| Data | `resources/pricing.json` | Bundled price list (17 models, 5 families, web search $0.01, empty geo table). Imported at build time. |
| Main | `src/main/domains/pricing/bundled.ts` | `loadBundledPriceList` (validated once, cached for the process), `pricingHash` (`sha256:` of `canonicalPricingJson`: price-affecting fields only, so `asOf`, `source` and labels do not change it). |
| Main | `src/main/domains/pricing/service.ts` | `setRates` / `resetModel` normalise the model id before checking and saving. `costState(hasMessages)`. |
| Main | `src/main/app/index.ts` `getPricing` | Bundled list + overrides from `settings.json` → `{ pricing, hash }`, or `null` (logged `pricing.load_failed`) when invalid. |
| Main | `src/main/worker/runner.ts` | Snapshots `getPricing()` at job start and passes it to the worker. `onPricedImport(hash)` after a `done` sync; `onRecalculated` after a completed reprice. |
| Parser | `src/main/domains/importer/parser/index.ts` `parseAssistant` | Skips `model: "<synthetic>"` records (session meta is still read). Reads `message.usage`: `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_creation.ephemeral_5m/1h_input_tokens`, `cache_read_input_tokens`, `server_tool_use.web_search_requests`, `speed`, `inference_geo`, `service_tier`. Missing values are `null`. `model` = `message.model` ?? `requestedModel`. |
| Parser | `parseCostState` | Only duration, lines added/removed, start time. No cost field is read. |
| Importer | `src/main/domains/importer/import.ts` `upsertMessage` | Insert or merge by `message_id`. Token columns in `MAX_MERGED_COLUMNS` merge by MAX ignoring NULL; text columns by COALESCE (first non-null wins). `PRICE_INPUT_CHANGED` resets `cost_status` and `derived_cost_micro_usd` to NULL when a token column rises or `model`, `speed` or `inference_geo` is first filled. |
| Engine | `src/analysis-engine/price-messages.ts` `priceSessionMessages` | Prices rows with `cost_status IS NULL` in the given sessions (or all), in one transaction. |
| Engine | `src/analysis-engine/recompute-stale.ts` | Sessions to recompute = touched by this run ∪ sessions missing metrics or rollup ∪ (when pricing is present) sessions with uncosted rows. Prices, then rebuilds metrics, then rollup. |
| Engine | `src/analysis-engine/reprice.ts` `repriceAll` | Per session, in one transaction: clear cost columns, price, rebuild that session's rollup. Cancel checked between sessions. |
| Engine | `src/analysis-engine/usage-rollup.ts` | Rebuilds rollup rows per session; cost = `sumNullable` of priced/fallback costs; `unpriced_count`, `incomplete_count`. |
| Worker | `src/main/worker/import-worker.ts` | `import` job: import, then `recomputeStale(pricing)`, then retention (on every path). `reprice` job: `repriceAll`, posts progress and `reprice_done`. |
| Main | `src/main/domains/dashboard/dashboard.ts` `getDashboardData` | All spend figures, `costReason`, unpriced and incomplete counts, from `usage_rollup`. Returns `costsStale: false`. |
| Main | `src/main/domains/dashboard/dashboard.ts` `getDashboard` | Consent gate, range validation, then sets `costsStale` from `pricingService.costState(hasMessages(db))`. |
| Main | `src/main/store/repositories/stored-data-summary.ts` | `sessionsWithUnpricedUsage`: sessions with any `unpriced` row. |
| Renderer | `features/dashboard/Dashboard.tsx` | Out-of-date banner with "Open Pricing" when `costsStale`. |
| Renderer | `features/dashboard/sections/KpiRow.tsx`, `SpendPerDay.tsx`, `SpendByProject.tsx`, `SpendByModel.tsx`, `Money.tsx` | Display. `Money` shows "Not available" + reason for NULL, and a Derived certainty mark. `SpendByModel` holds the estimate wording, per-row reasons, the unpriced notice with the Pricing link, and the incomplete notice. |
| Renderer | `features/settings/data-privacy/StoredData.tsx` | "Sessions with unpriced usage". |

## 3. Flows

### 3.1 Sync

```mermaid
flowchart TD
    S["runner.start"] --> P["snapshot getPricing() (may be null)"]
    P --> W["worker: importHistory"]
    W --> U["upsertMessage: MAX / COALESCE merge; PRICE_INPUT_CHANGED → cost_status NULL"]
    U --> R["recomputeStale(touched, pricing)"]
    R -->|"pricing != null"| PM["priceSessionMessages (cost_status IS NULL)"]
    PM --> M["recomputeSessionMetrics"]
    R -->|"pricing == null"| M
    M --> RU["recomputeUsageRollup"]
    RU --> RT["applyRetention"]
    RT -->|"done"| H["onPricedImport(hash): set appliedHash only if null"]
```

- Pricing, metrics and rollup are three separate transactions (review L4, open). A crash between them leaves rows priced but the rollup old; the touched set covers it on the same run, but `findIncompleteSessions` will not find it later.
- `recompute` runs on done, cancel and failure paths, so rows imported before a cancel are still priced.
- With `pricing === null`, rows keep `cost_status NULL`; `findIncompleteSessions(db, false)` is used, so those sessions are not re-queued every sync until pricing loads.

### 3.2 Pricing one message (`priceMessage`)

1. `resolvePrice(model)`, comparing `normalizeModelId` of the request with `normalizeModelId` of each list id:
   1. exact match → `exact`;
   2. else the longest list id such that the request is `listId + '-' + rest` and `rest` does not start with a digit → `prefix`;
   3. else the first family key the id **contains** (in `families` key order) → `fallback`;
   4. else `null`.
2. `inputTokens` or `outputTokens` NULL → `incomplete`, cost NULL (checked before the match result, so an unknown model with missing tokens is `incomplete`, not `unpriced`).
3. No match → `unpriced`, cost NULL.
4. Cache writes: if both 5m and 1h are NULL, the aggregate is charged at the 5m rate; otherwise 5m and 1h are used (NULL → 0) and the aggregate is ignored (review L1, open).
5. Long context: if `input + cacheRead + cw5m + cw1h > thresholdInputTokens`, all input-side terms × `inputMultiplier`, output × `outputMultiplier`.
6. `speed === 'fast'` and the model has `fastMultiplier` → token cost × it.
7. `inferenceGeoMultiplier[inferenceGeo]` if defined → token cost × it.
8. `+ webSearchRequests × webSearchPerRequest × 1e6` (not multiplied).
9. `Math.round` once. Status `fallback` for a family match, else `priced`.

Rates are USD per million tokens, so 1 rate unit = 1 micro-dollar per token.

Examples with the bundled list: `claude-opus-5-5-20260101` → exact `claude-opus-5-5`; `claude-opus-5-5-latest` → prefix `claude-opus-5-5`; `claude-fable-5-2` → fallback `claude-fable-5-1`; `claude-opus-55` → fallback `claude-opus-5-5`.

### 3.3 Custom prices and detected models

- `detectedModels` (`domains/pricing/operations.ts`) groups `unpriced` and `fallback` rows by normalised model id and hides ids that already have a custom price.
- The Pricing page saves that normalised id. `setRates` normalises again, so a raw dated id from an older renderer is stored under the same key.
- `sanitizeOverrides` normalises keys in the loaded view (`getPricingSettings`); two keys that collide keep the later one and log a drop. `settings.json` keeps the keys as stored. Only a save or reset of a model rewrites its keys (every stored key that normalises to it), so an unrelated write never removes an entry.

### 3.4 Recalculate

See [Pricing_Implementation.md](Pricing_Implementation.md) section 3.1. `repriceAll` reads stored tokens only, never source files. Each session's message costs and rollup change in one transaction, so a cancel or error leaves each session wholly old or wholly new. `session_metrics` is not touched (it holds no cost).

### 3.5 Overview (`getDashboardData` + `getDashboard`)

| Figure | Source | NULL rule |
|---|---|---|
| Headline spend | `SUM(cost_micro_usd)` over rollup rows with `hour_start` in `[from, now]` | `costReason`: `no_usage` (no rows) → `unpriced` (any unpriced) → `incomplete` (any incomplete) → `pricing_unavailable` (rows exist, none priced) |
| Spend over time | `SUM(cost_micro_usd)` per rollup hour, regrouped to the bucket (hour / local day / local week) | Bucket with no non-NULL cost → NULL, no reason |
| Spend by project | Rollup joined to `sessions.cwd`, grouped by last path segment; top 8 + Other | Projects with no priced cost are omitted |
| Spend by model | Rollup grouped by `model_key`; `avgMicroUsdPerSession = round(cost / distinct sessions)` | NULL cost with `reason` from `costReason` on the row's own sums |
| `unpricedCount`, `incompleteCount` | `SUM(unpriced_count)`, `SUM(incomplete_count)` | Drive the two notices in `SpendByModel` |
| `costsStale` | `pricingService.costState(hasMessages)` in the IPC handler | Drives the Overview banner |

Reason text (`lib/format.ts`): `unpriced` "Unpriced model", `incomplete` "Missing token counts", `pricing_unavailable` "Prices not loaded", `no_usage` "There were no requests in this range."

## 4. Storage

| Table | Columns | Notes |
|---|---|---|
| `api_messages` | `priced_model`, `cost_status` (CHECK in the four values), `derived_cost_micro_usd`; index on `cost_status` | NULL status = not priced yet. Source fields used: the token columns, `model`, `speed`, `inference_geo`, `web_search_requests`. |
| `usage_rollup` | `cost_micro_usd`, `unpriced_count`, `incomplete_count` | FK to `sessions` with cascade, so retention and delete remove cost with the session. |
| `settings.json` | `pricing.overrides` (normalised keys), `appliedHash`, `lastRecalculatedAt` | Prices are never in the database. |

The schema is the single pre-release migration `0000_init.sql`, regenerated from `schema.ts` with `npm run db:generate`. A database created before `incomplete_count` was added has the same `user_version` but the old table, so it must be deleted and re-synced.

## 5. Consent gating

Pricing happens only inside an `import` or `reprice` worker job, and both are refused by the runner without consent (`no_consent`). No IPC channel computes cost on demand. `dashboard:get` returns `no_consent` before reading anything, including `costsStale`.

## 6. Failure paths

| Case | Behaviour |
|---|---|
| Bundled list invalid | `getPricing` returns null; sync imports without pricing; costs NULL everywhere; Overview reason "Prices not loaded". The cached validation result means it stays invalid until the app is updated. |
| Unknown model | `unpriced`, NULL cost, counted in `unpriced_count`, listed in Pricing → detected models, unpriced notice with the Pricing link. |
| New version of a listed model (`claude-fable-5-2`) | Family price, `fallback`, listed in detected models as Using family price. |
| Missing input or output count | `incomplete`, NULL cost, counted in `incomplete_count`, incomplete notice (no Pricing link). |
| `<synthetic>` placeholder | Not imported as a request. |
| Streamed duplicate grows, or first supplies model / speed / region | Merged, cost reset, re-priced at the end of the same sync. |
| Pricing throws in `recomputeStale` | Logged `analysis.error`; next sync retries via `cost_status IS NULL`. |
| Reprice fails or is cancelled | Earlier sessions new, later sessions old; hash not written; Pricing and Overview banners stay. |

## 7. Differences from the spec

- **Time buckets** are UTC hours regrouped into local days; in time zones with a non-whole-hour offset an hour straddles two local days and is assigned by its start (review L3).
- **Partial cache-write split:** when only one of 5m / 1h is present, any remainder of the aggregate is not charged (review L1). The spec does not cover this case.

## 8. Not implemented

- Price effective dates; service-tier pricing (stored, not priced).
- Reconciliation with Claude Code's own cost or billing.
- Per-session cost on the Overview (removed from the contract; no screen shows sessions yet).

## 9. Source map

| Concern | File |
|---|---|
| Pure pricing | `src/shared/pricing.ts`, `src/shared/model-id.ts` |
| Price list | `resources/pricing.json`, `src/main/domains/pricing/bundled.ts`, `src/main/domains/pricing/service.ts` |
| Wiring | `src/main/app/index.ts` (`getPricing`, `onPricedImport`, `onRecalculated`), `src/main/worker/runner.ts`, `src/main/ipc/index.ts` |
| Parse and import | `src/main/domains/importer/parser/index.ts`, `src/main/domains/importer/import.ts` |
| Engine | `src/analysis-engine/price-messages.ts`, `recompute-stale.ts`, `reprice.ts`, `usage-rollup.ts` |
| Worker | `src/main/worker/import-worker.ts`, `messages.ts` |
| Schema | `src/main/store/schema.ts`, `src/main/store/migrations/0000_init.sql` |
| Read side | `src/main/domains/dashboard/dashboard.ts`, `src/main/domains/dashboard/dashboard.ts`, `src/main/store/repositories/stored-data-summary.ts`, `src/main/domains/pricing/operations.ts` (`detectedModels`, `hasMessages`) |
| Contract | `src/shared/contract/dashboard.ts` (`DashboardData`, `DashboardSpend`, `DashboardModelRow`), `common.ts` (`NullReason`), `pricing.ts` (`DetectedModel`) |
| Renderer | `src/renderer/src/features/dashboard/Dashboard.tsx`, `sections/*`, `src/renderer/src/lib/format.ts`, `features/settings/data-privacy/StoredData.tsx` |
| Tests | `tests/backend/domains/pricing/`, `tests/backend/domains/pricing/operations.test.ts`, `tests/backend/analysis-engine/` (`reprice`, `usage-rollup`, `recompute-stale`), `tests/backend/domains/importer/`, `tests/backend/domains/dashboard/dashboard.test.ts`, `tests/backend/store/repositories/stored-data-summary.test.ts`, `tests/backend/integration/import-worker.test.ts`, `tests/frontend/features/dashboard/`, `tests/e2e/data/pricing.spec.ts` |

## 10. Rules for changing it

1. Money is computed only in `priceMessage`. Main sums, the renderer formats.
2. Unknown cost is NULL in every layer; never coalesce cost to 0 in SQL or TypeScript.
3. Any column that changes a message's price must reset `cost_status` when it changes on merge (`PRICE_INPUT_CHANGED`).
4. Model ids are compared only after `normalizeModelId`, on every side: requests, list ids, override keys and detected models.
5. Keep `repriceAll` one transaction per session, and keep the rollup rebuild inside it.
6. A `NullReason` added to the contract needs a `reasonText` entry and a test.
7. Update the acceptance table in the spec and run `graphify update .`.
