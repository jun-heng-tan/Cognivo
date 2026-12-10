# Derived Cost: Code Review

| | |
| --- | --- |
| **Date** | 2026-11-21 |
| **Commit reviewed** | `f678216` (main; uncommitted doc changes not reviewed) |
| **Spec** | `docs/features/Derived_Cost_Spec.md` |
| **Implementation reference** | `docs/features/Derived_Cost_Implementation.md` (written for this review; moved to `docs/features/` and updated after the fixes) |
| **Code** | `src/shared/pricing.ts`, `src/shared/model-id.ts`, `resources/pricing.json`, `src/main/pricing/*`, `src/main/index.ts`, `src/main/import-runner.ts`, `src/main/importer/parser/index.ts`, `src/main/importer/import.ts`, `src/analysis-engine/{price-messages,recompute-stale,reprice,usage-rollup}.ts`, `src/main/worker/import-worker.ts`, `src/main/dashboard/dashboard.ts`, `src/main/store/summary.ts`, `src/main/ipc/pricing.ts`, `src/renderer/src/features/dashboard/sections/*`, `src/renderer/src/lib/format.ts` |
| **Baseline** | `vitest run tests/backend/{pricing,analysis-engine,dashboard,importer,store}`: 14 files, 158 tests pass. Renderer and e2e suites not run. |
| **Verification** | H1, H3 and M3 were reproduced with a scratch script calling `priceMessage` / `resolvePrice` against the bundled `pricing.json`. Other findings are from reading the code. |

The review itself changed no code. High and Medium findings were fixed afterwards; see [section 5](#5-resolution). Each finding is marked:

- **Defect (confirmed):** the code does the wrong thing today.
- **Risk (potential):** correct on the happy path, but fails under plausible conditions.
- **Improvement:** works as specified; could be clearer or more robust.

---

## 1. Overall assessment

The core is well designed. Money is computed in one pure function, in integer micro-dollars, rounded once. NULL-not-zero is applied consistently from `priceMessage` through `sumNullable` in the rollup to `Money` in the renderer. The streaming-duplicate merge (MAX ignoring NULL, cost reset only when a token rises) is correct and well tested in both arrival orders. `repriceAll` gives each session an atomic old-or-new switch, which is exactly what the spec asks for. `cost-state` is cleanly cut off from cost. Test coverage of the pure function and the engine is strong.

The weaknesses are at the boundaries of model matching and in what the Overview tells the user:

1. **Model matching is inconsistent between the request and the override.** A custom price set for a detected model whose id carries a date suffix or `[1m]` tag is never applied, so the user's fix silently does nothing.
2. **Prefix matching crosses model versions** and labels the result as an exact price. An unreleased `claude-fable-5-2` gets Fable 5 rates (4× the cache-read rate of Fable 5.1) with no "Using family price" signal.
3. **Claude Code's `<synthetic>` placeholder messages are likely counted as unpriced usage**, which would trigger the "models without a price" notice for every user and list `<synthetic>` as a model to price.
4. **The "not available" reasons don't distinguish causes.** A broken price list, an unknown model and a missing token count all surface as "Unpriced model" / "models without a price".

### Findings at a glance

| # | Severity | Type | Title | Status |
|---|---|---|---|---|
| H1 | High | Defect | Custom price for a dated / tagged / upper-case model id never matches | Fixed |
| H2 | High | Risk | `<synthetic>` messages are priced as `unpriced` and trigger the unpriced notice | Fixed (defensive) |
| H3 | High | Defect | Prefix match crosses versions and is labelled `priced`, not family fallback | Fixed |
| M1 | Medium | Defect | Price list failure reported as "Unpriced model" | Fixed |
| M2 | Medium | Defect | Unpriced notice and counts include `incomplete` messages but blame missing prices | Fixed |
| M3 | Medium | Defect | Prefix match has no separator boundary (`claude-opus-55` → `claude-opus-5`) | Fixed |
| M4 | Medium | Defect | Recent sessions' cost and `fallbackCount` are computed but never shown | Fixed (removed) |
| M5 | Medium | Risk | A duplicate that changes only `model`, `speed` or `inference_geo` is not re-priced | Fixed |
| M6 | Medium | Improvement | Overview shows mixed old/new prices after a price change with no indicator | Fixed |
| L1 | Low | Risk | Partial 5m/1h split drops the remainder of the aggregate cache write | Open |
| L2 | Low | Defect | "There was no activity" shown for projects when activity exists but is unpriced | Open |
| L3 | Low | Risk | Non-whole-hour time zones: UTC hour rollup misattributes up to 30/45 min per day | Open |
| L4 | Low | Improvement | Sync pricing, metrics and rollup are separate transactions | Open |
| L5 | Low | Improvement | Rollup bucket key uses a literal `\u0000` string, not a NUL character | Open |
| L6 | Low | Improvement | Test and doc hygiene | Partly fixed |

---

## 2. Findings

### H1. Custom price for a dated / tagged model id never matches — Defect (confirmed)

**Where:** `src/main/ipc/pricing.ts:27-54` (`detectedModels`), `src/main/pricing/service.ts` (`setRates`), `src/shared/pricing.ts:151-172` (`effectivePricing`), `src/shared/pricing.ts:175-194` (`resolvePrice`).

`detectedModels` groups by the raw `api_messages.model`. The Pricing page offers that raw id; `setRates` stores the override under it; `effectivePricing` adds a model whose `id` is that raw string. But `resolvePrice` normalises the request (`claude-newmodel-20261101` → `claude-newmodel`) and compares against un-normalised list ids. Exact fails, and prefix fails because `claude-newmodel` does not start with `claude-newmodel-20261101`.

**Reproduced:** override `{ 'claude-newmodel-20261101': {...} }`, request model `claude-newmodel-20261101` → `{ microUsd: null, status: 'unpriced' }`.

**Impact:** the user sets a price, recalculates, and the usage stays unpriced and the model stays in "detected". Dated ids are the normal form Claude Code writes, so this is the common case for a new model, not an edge case. The same applies to `[1m]` tags and any upper-case id.

**Fix:** normalise in one place. Either key overrides by `normalizeModelId(id)` (in `setRates`, `sanitizeOverrides` and `effectivePricing`) and have `detectedModels` group by the normalised id, or normalise list ids inside `resolvePrice`. Add a test: dated detected model → set price → `priceMessage` returns `priced`.

### H2. `<synthetic>` messages counted as unpriced usage — Risk (verify against real history)

**Where:** `src/main/importer/parser/index.ts:30-90`, `src/shared/pricing.ts:197-205`.

Claude Code writes assistant records with `"model": "<synthetic>"` and zero usage for locally generated messages (API errors, interrupted turns). The parser has no special case, so these rows are stored with input/output `0`, resolve to no price and become `unpriced`.

**Reproduced (function level):** `priceMessage({ model: '<synthetic>', inputTokens: 0, outputTokens: 0, ... })` → `unpriced`.

**Impact (if such records are present, which should be confirmed with the `claude-code-history` skill or a real file):** `unpricedCount > 0` for almost every user, so the Overview always says "Some usage is from models without a price"; "Sessions with unpriced usage" is inflated; Pricing → detected models offers `<synthetic>` for a custom price.

**Fix:** skip `<synthetic>` at parse time (preferred: it is not an API response), or treat a zero-token message as priced at 0 µ$ with a distinct status. Add a parser fixture.

### H3. Prefix match crosses versions and is labelled `priced` — Defect (confirmed)

**Where:** `src/shared/pricing.ts:184-187, 235`.

The list contains both `claude-fable-5` and `claude-fable-5-1`. An unknown `claude-fable-5-2` matches the longest prefix, `claude-fable-5`, and gets status `priced`.

**Reproduced:** `claude-fable-5-2` → `claude-fable-5` (prefix); `claude-opus-5-7` → `claude-opus-5`; `claude-sonnet-5-6-20270101` → `claude-sonnet-5`.

**Impact:** a new model is costed at an older sibling's rates (Fable 5 cache read is $1.00/M versus $0.25/M for Fable 5.1), and because the status is `priced` it never appears in detected models and is never marked "Using family price". The user has no way to notice. This silently undermines the spec's "unknown models are flagged" intent, even though rule 2 is followed literally.

**Fix:** decide what the prefix rule is for. If it is only meant to absorb suffixes the normaliser does not strip (e.g. `-latest`, `-v2`), restrict it to a non-numeric continuation and treat a numeric continuation as an unknown version → family fallback. At minimum, report prefix matches as `fallback` so they surface. Update spec section 3 to say which.

### M1. Price list failure reported as "Unpriced model" — Defect (confirmed)

**Where:** `src/main/dashboard/dashboard.ts:170-171`, `SpendByModel.tsx:77,100`, `src/shared/ipc-contract.ts:115`.

When `getPricing` returns null, rows keep `cost_status NULL`; rollup cost is NULL and `unpriced_count` is 0. The headline reason is still `unpriced` (rows exist, cost is NULL), and the model table passes a hard-coded `reason="unpriced"`. The user is told their models lack a price, and the Pricing page shows a load error with no models: the two screens contradict each other. The spec (section 5) wants "not available" here, which is met, but the reason is wrong.

**Fix:** add a `NullReason` such as `pricing_unavailable`, chosen when `tot.cost === null && tot.unpriced === 0 && tot.n > 0` (or pass a `pricingLoaded` flag into `getDashboardData`). Pass the per-row reason from main instead of hard-coding it in the renderer.

### M2. Incomplete messages blamed on missing prices — Defect (confirmed)

**Where:** `usage-rollup.ts:99-101`, `dashboard.ts:159`, `SpendByModel.tsx:110-125`, `summary.ts:33-35`.

`unpriced_count` and `sessionsWithUnpricedUsage` include `incomplete` rows. The notice then says "Some usage is from models without a price… Set a price in Pricing". For a user whose only gap is a message missing `output_tokens` (an interrupted stream), the link leads to a page with nothing to fix.

**Fix:** keep `unpriced` and `incomplete` as separate counts in the rollup and the contract. Show the Pricing link only for unpriced; for incomplete, say "Some requests were missing token counts and are not included."

### M3. Prefix match has no separator boundary — Defect (confirmed)

**Where:** `src/shared/pricing.ts:186`.

`id.startsWith(m.id)` matches `claude-opus-55` to `claude-opus-5`. Require the next character to be `-` (or end of string). Small change, independent of H3's policy decision.

### M4. Recent sessions' cost and `fallbackCount` never shown — Defect (confirmed)

**Where:** `dashboard.ts:285-309`, `ipc-contract.ts:141`; no renderer reference outside `test-data.ts`.

Spec section 4 lists "the cost of recent sessions" on the Overview and section 3 says family-priced requests are marked "Using family price". Main computes both; no component renders them. Either render them or remove them from the contract and correct the spec (and the acceptance row that currently marks Overview as Met).

### M5. Non-token changes on a duplicate are not re-priced — Risk

**Where:** `src/main/importer/import.ts:277-307`.

`model`, `speed` and `inference_geo` merge with COALESCE (first non-null wins) and do not reset `cost_status`. If the first copy of a response has `speed` NULL and a later one has `fast`, the stored speed becomes `fast` but the cost stays at the standard rate. Same for a first copy with a NULL model. Unlikely with today's Claude Code, but it breaks rule 3 of the implementation reference ("any column that changes a price must reset cost").

**Fix:** extend the reset condition with `(model IS NULL AND excluded.model IS NOT NULL) OR (speed IS NULL AND excluded.speed IS NOT NULL) OR (inference_geo IS NULL AND excluded.inference_geo IS NOT NULL)`.

### M6. Mixed old/new prices on the Overview with no indicator — Improvement

**Where:** `src/main/index.ts:260-262`, `src/main/pricing/service.ts:100-105`.

After a custom price is saved, or after an app update changes the bundled list, every sync prices new usage at the new rates while stored usage keeps the old ones. This matches the spec ("out of date until the user recalculates"), but the only signal is the banner on the Pricing page. A user on the Overview sees a total that mixes two price lists. Surface `costState === 'stale'` on the Overview spend panels with a link to Pricing.

### L1. Partial 5m/1h split drops part of the aggregate — Risk

**Where:** `src/shared/pricing.ts:209-211`.

If only `ephemeral_5m_input_tokens` is present and `cache_creation_input_tokens` is larger, the difference is charged at zero. Charge `max(0, aggregate − 5m − 1h)` at the 5m rate when the aggregate is present. Add a test.

### L2. "No activity" shown when activity is unpriced — Defect

**Where:** `SpendByProject.tsx:33-34`, `SpendByModel.tsx:53-54`.

`SpendByProject` omits projects with no priced cost, so an all-unpriced range shows "There was no activity in this range." beside a Sessions KPI that is non-zero. Use the headline `spend.reason`.

### L3. Non-whole-hour time zones — Risk

**Where:** `usage-rollup.ts:38-42`, `dashboard.ts:99-105, 141-147`.

Rollup hours are UTC. For India (+5:30) or Nepal (+5:45), local midnight is not on a rollup boundary: the `today` range excludes the rollup hour that started before midnight, and day buckets assign a straddling hour by its start. Totals for a single day can be off by up to one hour of usage. Document it, or roll up at 15-minute granularity if those markets matter.

### L4. Sync recompute is three transactions — Improvement

**Where:** `recompute-stale.ts:64-72`.

A crash after `priceSessionMessages` but before `recomputeUsageRollup` leaves messages priced and the rollup stale, and `findIncompleteSessions` will not find it (rollup rows exist, nothing has `cost_status NULL`). Wrap the three steps per session in one transaction, as `repriceAll` already does.

### L5. Rollup bucket key — Improvement

**Where:** `usage-rollup.ts:77`. `` `${hour}\\u0000${modelKey}` `` is the six characters `\u0000`, not a NUL. Harmless today (neither part can contain it), but misleading. Use `'\u0000'` or a nested map.

### L6. Test and doc hygiene — Improvement

- No test for H1, H2, H3, M3, M5 or L1. Each is a few lines in `pricing.test.ts` / `importer.test.ts`.
- Renderer: no test asserts the estimate wording, the unpriced notice or the Pricing link (already marked Partial in the spec).
- `usage-rollup.test.ts` "stores no cost columns" is stale (already noted in the spec).
- `src/shared/pricing.ts:196` cites "Derived_Cost_Plan section 5", and the spec links `Derived_Cost_Plan.md`; that file is deleted in the working tree.
- The spec and `Pricing_Implementation.md` link `docs/features/Derived_Cost_Implementation.md`; the reference written for this review is in `docs/reviews/`. Move it to `docs/features/` if it is to be the maintained reference.

---

## 3. Spec acceptance, re-checked

| Criterion (spec section 9) | Spec says | Review |
|---|---|---|
| Priced from tokens; `cost-state` never used for cost | Met | Agree. |
| Per-type rates, fallbacks, multipliers, rounding | Met | Agree for the stated rules; L1 is an unstated case. |
| Exact → prefix → family; unknown unpriced; incomplete | Met | **Partial.** H3 and M3: prefix matching mislabels new versions. H1: custom prices for detected ids don't match. |
| Streaming duplicates | Met | Agree for tokens; M5 for non-token columns. |
| Overview figures, reasons, counts, labels | Met | **Partial.** M1 (wrong reason), M2 (incomplete counted as unpriced), M4 (recent-session cost and fallback count not shown). |
| Estimate wording and unpriced notice | Partial | Agree. |
| Stored data summary | Met | Met as specified; inflated by H2 and M2. |
| Recalculation atomic per session | Met | Agree. |
| Price list failure → not available | Met | Met for the value; M1 for the reason. |

## 4. Suggested order

1. H1 and M3 (small, contained in `pricing.ts` / `service.ts` / `ipc/pricing.ts`, with tests).
2. H2 (confirm against a real history, then a parser filter).
3. H3 (needs a spec decision on what a prefix match means).
4. M1 + M2 together (contract change: separate `incomplete` count and a `pricing_unavailable` reason).
5. M4, M6, then the Low items.

## 5. Resolution

High and Medium findings fixed after the review. Decisions: a numeric continuation after a prefix is a new version (family price); recent-session cost and `fallbackCount` were removed rather than rendered; the `usage_rollup` change went into the single pre-release migration `0000_init`, regenerated with `npm run db:generate` (a database created earlier must be deleted and re-synced).

| # | Fix | Tests |
|---|---|---|
| H1 | `resolvePrice` normalises list ids as well as the request. `sanitizeOverrides`, `service.setRates` / `resetModel` and `detectedModels` key by `normalizeModelId`. | `pricing.test.ts` "applies a custom price to dated, tagged and upper-case forms of its model", "keys overrides by normalised id; the later of two colliding keys wins"; `ipc/pricing.test.ts` "groups dated and tagged variants under one normalised id, and saves that id" |
| H2 | `parseAssistant` skips `model: "<synthetic>"`. No real `<synthetic>` record was found in the local history, so this is defensive. | `parser.test.ts` "skips <synthetic> assistant records" |
| H3 + M3 | Prefix step requires `listId + '-'` and skips a continuation that starts with a digit, so it falls through to the family price (`fallback`). | `pricing.test.ts` "treats a numeric continuation as a new version and uses the family price", "keeps the prefix price for a non-numeric continuation", "only matches a prefix that ends at a hyphen" |
| M1 + M2 | `usage_rollup.incomplete_count` added (`fallback_count` removed); `unpriced_count` counts unpriced only. `NullReason` gains `incomplete` and `pricing_unavailable`; `costReason` picks the reason for the headline and each model row. `SpendByModel` uses the row reason and shows a separate incomplete notice without the Pricing link. Stored data summary counts unpriced only. | `dashboard.test.ts` reason and count tests; `usage-rollup.test.ts` "sums priced and fallback cost, and counts unpriced and incomplete separately"; `reprice.test.ts`; `summary.test.ts`; `sections.test.tsx` notice and reason tests |
| M4 | `DashboardRecentSession`, `recentSessions` and `fallbackCount` removed from the contract and `dashboard.ts`. Family pricing stays visible in Pricing → Detected models. | `dashboard.test.ts` "empty database returns nulls with reasons, not zeros" (no `recentSessions`) |
| M5 | `PRICE_INPUT_CHANGED` also resets cost when `model`, `speed` or `inference_geo` is first filled. | `importer.test.ts` "resets cost_status when a duplicate first fills speed, inference_geo or model" |
| M6 | `handleDashboardGet` sets `costsStale` from the pricing service; `Dashboard.tsx` shows a banner with "Open Pricing". | `dashboard.test.ts` "reports costsStale from the pricing service, checking for stored messages"; `Dashboard.test.tsx` stale banner tests |
| L6 (part) | Renderer tests for the estimate wording, unpriced notice and Pricing link; stale "stores no cost columns" test replaced; dead `Derived_Cost_Plan` references removed; implementation reference moved to `docs/features/`. | — |

Verification: `vitest run` 58 files / 567 tests pass (including the migration drift test); `npm run typecheck` and `npm run lint` clean. E2E: 25/25 pass, with two additions in `tests/e2e/data/pricing.spec.ts` (Overview stale banner; dated unknown model priced end to end).
