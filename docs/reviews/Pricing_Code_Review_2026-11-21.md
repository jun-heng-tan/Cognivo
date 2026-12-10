# Cognivo: Pricing Code Review

| | |
| --- | --- |
| **Date** | 2026-11-21 (first review), re-reviewed 2026-11-21 |
| **Commits reviewed** | First review: `f678216`. Re-review: `ae59eda` "feat: Code Review for Derieving Cost" |
| **Scope** | Everything behind [Pricing_Spec.md](../features/Pricing_Spec.md) and [Pricing_Implementation.md](../features/Pricing_Implementation.md): `resources/pricing.json`, `src/shared/pricing.ts`, `src/shared/model-id.ts`, `src/main/pricing/`, `src/main/ipc/pricing.ts`, `src/main/ipc/dashboard.ts` (new `costsStale`), `src/main/settings/settings-store.ts` (pricing parts), `src/main/import-runner.ts` (`startRecalculate`), `src/main/worker/import-worker.ts` (reprice job), `src/analysis-engine/reprice.ts`, `price-messages.ts`, `usage-rollup.ts`, the wiring in `src/main/index.ts`, and `src/renderer/src/features/settings/pricing/` |
| **Baseline** | At `ae59eda`, the pricing and dashboard suites pass: 11 files, 170 tests (`tests/backend/pricing`, `ipc/pricing`, `reprice`, `settings-store`, `import-runner`, `dashboard`, `frontend/.../pricing`, `frontend/.../dashboard`). |

No code was changed for this review. Every finding cites the code it is based on. H1 and H2 were reproduced against `f678216`, and then re-run against `ae59eda`, with a script that calls `resolvePrice`, `effectivePricing` and `priceMessage` on the shipped `pricing.json`.

---

## 0. Re-review at `ae59eda`

Commit `ae59eda` fixes **both High findings** and the model-key part of L6, and adds tests for each. It does **not** touch `settings-store.ts`, `pricing/index.ts`, `reprice.ts`, `import-runner.ts` or any file in `features/settings/pricing/`. So M1, M2 and L1 to L5 still apply exactly as written. The commit also adds an out-of-date banner to the Overview, which `Pricing_Spec.md` still forbids (new finding D6).

| # | Severity | Title | Status at `ae59eda` |
| --- | --- | --- | --- |
| H1 | High | A custom price for a detected model with a dated or suffixed id never applies | **Resolved** |
| H2 | High | Prefix matching prices unknown newer versions as an older model, with status `priced` | **Resolved** |
| M1 | Medium | Invalid or orphaned custom prices are erased on the next settings write, not ignored | **Resolved** after re-review (see "M1/M2 fix") |
| M2 | Medium | The pricing hash covers metadata, so a change to `asOf` or a label alone marks costs out of date | **Resolved** after re-review (see "M1/M2 fix") |
| L1 | Low | "Costs recalculated in N minutes": the relative time uses a clock frozen when the page mounted | Still applies |
| L2 | Low | The guard that disables Reset while busy never applies | Still applies |
| L3 | Low | Three copies of the 4-decimal rule that disagree on trailing zeros | Still applies |
| L4 | Low | A failed recalculation's error comes back on a later, unrelated stale banner | Still applies |
| L5 | Low | No upper bound on a rate | Still applies |
| L6 | Low | `detectedModels` uses the first row's state and groups by raw id | **Partly resolved**: the grouping is fixed, but the state still comes from the first row |
| L7 | Low | **New:** after Reset, a model with no bundled price is shown nowhere on the page until the user recalculates | New |
| N1 | Nit | `pricing:get` reads and parses `settings.json` about five times per call | Still applies. Every Overview load now pays this cost as well (N2). |
| N2 | Nit | **New:** `costState` (a SHA-256 of the whole list) runs on every `dashboard:get`, and `resolvePrice` re-normalises every list id for every message | New |
| D1 | Docs | Broken links to `Derived_Cost_Plan.md` / `Derived_Cost_Implementation.md` | **Resolved** after re-review |
| D2 | Docs | Detected-models acceptance row should be Partial | **Superseded**: it can now be Met, but its evidence column needs the new tests |
| D3 | Docs | Implementation doc does not say matching runs on the normalised id | **Resolved** |
| D4 | Docs | Spec says an invalid rate is "ignored", but the code erases it | **Resolved** after re-review |
| D5 | Docs | Spec does not say which list changes make costs out of date | **Resolved** after re-review |
| D6 | Docs | **New:** spec §5 and the acceptance table say the Overview shows no banner, but it now does | New |

### M1/M2 fix (after the re-review, uncommitted working tree on top of `ae59eda`)

- **M1.** `settings-store.ts` now keeps `pricing.overrides` on disk exactly as stored:
  - `update()` writes the raw object it reads from the file (`rawOverrides()`), never the sanitised view. A sync, a consent change or a retention change copies custom prices through unchanged.
  - `setOverrides(map)` is replaced by `setOverride(modelId, rates)`, `removeOverride(modelId)` and `clearOverrides()`. These edit the raw object: the first two replace or remove every stored key that normalises to the model and leave other models' entries alone, even invalid ones.
  - `service.setRates`, `resetModel` and `resetAll` use them.
  - An invalid or orphaned entry is now ignored until Reset. If the bundled list fails to load, custom prices are not used but stay on disk.
- **M2.** `canonicalPricingJson` hashes an allow-list of fields that affect price:
  - per model: the id, the five rates, `longContext` and `fastMultiplier`;
  - for the list: `families`, `tools` and `inferenceGeoMultiplier`.

  `asOf`, `source`, `schemaVersion`, labels and `model.family` are excluded. As agreed, there is no migration: existing installs see the out-of-date banner once, and one recalculation clears it.
- **Tests added:**
  - `settings-store.test.ts`: "keeps an invalid override on disk across unrelated writes", "setOverride replaces every stored key for that model and leaves other entries alone", "removeOverride removes every stored key for the model, including invalid ones", "setOverride keeps only valid fields";
  - new `settings-store-bundle-failure.test.ts`;
  - `ipc/pricing.test.ts`: "a save or reset of one model keeps an unrelated invalid override on disk";
  - `pricing.test.ts`: "ignores asOf, source, labels and model family…", "changes when any price-affecting field changes";
  - e2e `pricing.spec.ts`: "an invalid custom price in settings.json is ignored and survives a sync". This test was confirmed to fail against the old code.
- **Docs updated:** `Pricing_Spec.md` (§1 link, §5, §7.4, §7.5, §8), `Pricing_Implementation.md` (§1, §2, §3.1, §6, §8, §10) and `Derived_Cost_Implementation.md`.
- **Still open from the same pattern:** a `settings.json` that exists but cannot be read still falls back to defaults on the next write ([Architecture_Code_Review_2026-11-17.md](Architecture_Code_Review_2026-11-17.md) H1).

### How H1 was fixed (verified)

- `detectedModels` now groups by `normalizeModelId(model)` and returns the normalised id (`src/main/ipc/pricing.ts:41-58`).
- `setRates` and `resetModel` normalise the incoming id before validating, saving or deleting it (`src/main/pricing/service.ts:108-117`, `146-148`). This means an older renderer that still sends a dated id also works.
- `sanitizeOverrides` now keys every override by the normalised id, so overrides saved before the fix are migrated when they are next loaded (`src/shared/pricing.ts:121-154`).
- `resolvePrice` normalises the ids on both sides before comparing.
- The new tests are `ipc/pricing.test.ts` "groups dated and tagged variants under one normalised id, and saves that id" and `pricing.test.ts` "applies a custom price to dated, tagged and upper-case forms of its model". Together they cover the path from detection through Set price to pricing and Reset.

### How H2 was fixed (verified)

`resolvePrice` (`src/shared/pricing.ts:193-203`) now accepts a prefix only when it ends at a `-` and the remaining text does **not** start with a digit. A newer version therefore falls through to the family price, with status `fallback`, and appears under Detected models. Re-running the script against `ae59eda`:

```
claude-opus-5-6             -> claude-opus-5-5   fallback
claude-fable-5-2            -> claude-fable-5-1  fallback
claude-sonnet-5-7-20270101  -> claude-sonnet-5-5 fallback
```

Tests: `pricing.test.ts` "treats a numeric continuation as a new version and uses the family price", "keeps the prefix price for a non-numeric continuation", "only matches a prefix that ends at a hyphen".

A non-numeric continuation such as `claude-opus-5-5-latest` still matches as `prefix` with status `priced`, so it does not appear under Detected models. That is a reasonable choice, since those are aliases of the same model, but it should be stated in the implementation doc §3.4.

---

## 1. Summary

The feature is well built overall. Validation runs in main and the renderer is not trusted. Consent is checked in main. Recalculation runs on the worker, takes a snapshot when it starts, records that snapshot's hash, and commits one transaction per session, so a session's costs are never half old and half new. The "stale" check, a hash compared with the applied hash, is simple and testable. Unknown prices stay `NULL` and are never shown as $0. Test coverage of the documented flows is good.

The first review found two serious problems in **model matching**. Both are fixed in `ae59eda` (section 0). The open items are now:

1. **Custom prices are erased rather than ignored** in some failure cases (M1). This is now the most important open item, because it breaks spec §7.2 ("removed only by Reset").
2. **A list update that changes no price marks costs out of date** (M2). Since `ae59eda`, users will see this on the Overview as well as on the Pricing page.
3. A handful of small UI defects, plus documentation that has drifted from the code.

---

## 2. Findings

### H1. A custom price for a detected model with a dated or suffixed id never applies (resolved in `ae59eda`)

**Where (at `f678216`):** `src/main/ipc/pricing.ts:28-43`, `src/main/pricing/service.ts:114,140`, `src/shared/pricing.ts:155-171,180-182`, `src/shared/model-id.ts:5-11`.

`detectedModels` returned the raw transcript id (for example `claude-sonnet-6-20270101`), and Set price saved the override under that raw id. `resolvePrice`, however, looked prices up by the normalised id (`claude-sonnet-6`), so the override was never matched. The row showed as **Custom**, the user recalculated, and every cost stayed at the family price.

**Status:** resolved. See section 0.

### H2. Prefix matching priced unknown newer versions as an older model, with status `priced` (resolved in `ae59eda`)

**Where (at `f678216`):** `src/shared/pricing.ts:184-187`, `234-235`.

`claude-fable-5-2` was priced as `claude-fable-5`, whose cache read is $1.00/MTok against Fable 5.1's $0.25. It was also marked `priced`, so it never appeared under Detected models and the user could not set a price.

**Status:** resolved. See section 0.

### M1. Invalid or orphaned custom prices are erased on the next settings write, not ignored (resolved after re-review)

**Where:** `src/main/settings/settings-store.ts:141-145` (`parsePricing`), `:218-221` (`update`), `:260-263` (`setOverrides`). This file is unchanged in `ae59eda`.

`read()` returns overrides that have already been sanitised. Every write, including `setLastSyncedAt`, `grantConsent` and `setRetention`, does `{ ...read(), ...patch }`, so it writes the sanitised overrides back to disk. As a result:

- **An invalid rate is permanently deleted** the next time any setting is saved. Spec §7.4 says it is "ignored, the default is used". Spec §7.2 says custom prices "are removed only by Reset".
- **If the bundled list fails to load,** `parsePricing` returns `overrides = {}`, and `setOverrides` writes `{}`. The next sync stamps `lastSyncedAt`, and **every custom price is wiped.** Spec §7.5 covers this failure mode, so it is a supported state.
- **An app update that removes a model from the bundle** turns a partial override for it (for example only `input`) into a "non-bundled model needs all five rates" drop, and the next write deletes it.
- **New since `ae59eda`:** when two stored keys normalise to the same id, `sanitizeOverrides` keeps the later one and reports the other as `duplicate after normalising`. The next write then deletes the other one. This only affects a hand-edited file, so it is low risk, but it follows the same pattern. Rewriting legacy raw keys to their normalised form on write is fine and intended.

This is the same fail-open pattern as H1 in [Architecture_Code_Review_2026-11-17.md](Architecture_Code_Review_2026-11-17.md), applied to pricing.

**Fix:** keep the raw `pricing.overrides` object on disk unchanged and sanitise only when building `PricingSettings` for callers. `update` should merge the patch into the raw parsed JSON, not into the sanitised view. If bundle loading fails, return the raw overrides untouched rather than `{}`. Add a test: write an invalid override, call `setLastSyncedAt`, and assert the raw entry is still on disk.

### M2. The pricing hash covers metadata, so a change to `asOf` or a label alone marks costs out of date (resolved after re-review)

**Where:** `src/shared/pricing.ts:258-272` (`canonicalPricingJson`), `src/main/pricing/index.ts:19-21`. Both are unchanged in `ae59eda`.

The hash includes everything except `customIds`: `source`, `asOf`, every `label` and `family`. An app update that only moves `asOf`, or fixes a label typo, makes every user's costs "out of date". They then run a full recalculation that changes nothing.

Since `ae59eda`, the Overview also shows a banner when `costsStale` is true (`src/main/ipc/dashboard.ts:23`, `Dashboard.tsx:110-118`). So a release that only updates metadata now shows a warning on the app's main page to every user who has stored usage. That makes this finding more important than it was in the first review.

**Fix:** hash only the inputs that affect price: per-model `id`, the five rates, `longContext` and `fastMultiplier`, plus `families`, `tools` and `inferenceGeoMultiplier`. Add a test that changing only `asOf` or a label leaves the hash unchanged.

### L1. "Costs recalculated in N minutes": the relative time uses a clock frozen when the page mounted (still applies)

**Where:** `src/renderer/src/features/settings/pricing/Pricing.tsx:52`, `184-190`.

`const [now] = useState(() => Date.now())` is set once when the page mounts. The usual flow is to open Pricing, edit a price, recalculate, and wait. `lastRecalculatedAt` is then later than `now`, and `formatRelative` (`lib/format.ts`) returns a future phrase such as **"Costs recalculated in 3 minutes"**. **Fix:** compute `now` at render time, or refresh it when `refreshKey` changes.

### L2. The guard that disables Reset while busy never applies (still applies)

**Where:** `Pricing.tsx:211`, `PriceTable.tsx:63`.

`busyModelId={busy ? '*' : null}` is compared with `busyModelId === r.modelId`, and that is never true. Reset stays enabled during a reset, so a double click sends two IPC calls. **Fix:** pass the id of the row being reset, or a boolean, and disable Edit as well.

### L3. Three copies of the 4-decimal rule that disagree on trailing zeros (still applies)

**Where:** `src/shared/pricing.ts:112-115` (`hasMaxDecimals`), `src/main/pricing/service.ts:41-47` (`checkNumber`), `renderer/.../rates.ts:23-31` (`validateRate`).

Main checks the numeric value. The renderer counts characters after the dot. So `"1.50000"` is blocked in the editor ("at most 4 decimal places"), although main would accept it as `1.5`. **Fix:** have `checkNumber` reuse the exported `hasMaxDecimals`. In the renderer, either strip trailing zeros before counting or validate `Number(t)` with the same shared helper. `src/shared` already runs in the renderer.

### L4. A failed recalculation's error comes back on a later, unrelated stale banner (still applies)

**Where:** `Pricing.tsx:85`, `181`.

`statusFailed` comes from the runner's **last** status, which stays `error / recalculate` until another run starts. If the user then changes a price, the new stale banner shows "Costs could not be recalculated…" at once. **Fix:** show the status error only for the run this page started (compare against `startedKey`), or clear it when costs become stale again.

A related minor point: `resetModel` (`Pricing.tsx:111`) ignores an `{ ok: false }` result and reports nothing.

### L5. No upper bound on a rate (still applies)

**Where:** `service.ts:41-47`, `rates.ts:23-31`.

Any finite number of 0 or more is accepted. A typo such as `50000000` for 50 gives `tokens × rate` micro-dollars. Summed in `usage_rollup` and the dashboard queries, this can exceed `Number.MAX_SAFE_INTEGER` and lose precision without any error. **Fix:** set a generous ceiling (for example $10,000/MTok) and add a `too_large` error code.

### L6. `detectedModels` uses the first row's state (grouping resolved; state still applies)

**Where:** `src/main/ipc/pricing.ts:44-55`.

- **Resolved:** `claude-x` and `claude-x-20270101` are now one detected model.
- **Still applies, and now more likely:** if the rows grouped under one id have different states (some `unpriced`, some `fallback`, for example because the list changed and some sessions were not recalculated), `state` and `fallbackModelId` come from whichever row SQLite returns first. Grouping several raw ids under one key makes such mixes more common. **Fix:** prefer `fallback` (with its `pricedModel`) when any row in the group has one, or add an `ORDER BY` so the choice is deterministic.

### L7. After Reset, a model with no bundled price is shown nowhere on the page until the user recalculates (new)

**Where:** `src/main/ipc/pricing.ts:28-40` (`detectedModels`), `src/main/pricing/service.ts:146-148` (`resetModel`), `src/shared/pricing.ts` (`effectivePricing`, which adds a row only for models that have an override).

**Steps:**

1. `claude-new` matches no listed model or family, so its messages are stored as `unpriced` and it appears under Detected models.
2. The user clicks Set price, enters all five rates and recalculates. The messages are now stored as `cost_status = 'priced'`, `priced_model = 'claude-new'`, and the model is a Custom row in the price table.
3. The user clicks **Reset** on that row.

**Result:**

- The override is removed, so `effectivePricing` no longer adds a `claude-new` entry and the row **leaves the price table**.
- `detectedModels` reads the *stored* status (`WHERE cost_status IN ('unpriced','fallback')`). The stored rows still say `priced` from the last recalculation, so the model **does not come back under Detected models** either.
- The stale banner appears, but nothing on the page names `claude-new`. The Overview keeps showing its usage at the removed custom price until the user recalculates. Only then do the rows become `unpriced` again and the model reappears.

Spec §4 says "**Reset** removes the custom price, and the model returns to Unpriced or Using family price". In the UI, that happens only after a recalculation. The same gap applies to a model detected as `fallback` (for example `claude-opus-new`) after it has been given a custom price and recalculated.

**Fix:** work out detection from the **current** effective prices instead of the stored status. Read `SELECT model, COUNT(*) FROM api_messages GROUP BY model` (there are only a handful of distinct models), run `resolvePrice` on each against `service.effective()`, and keep the ones that come back `null` (Unpriced) or `fallback` (Using family price). This keeps the request counts and the "Using <model> prices" label correct right after any Save or Reset. It also fixes L6, because the state then comes from the current prices rather than from whichever stored row SQLite returns first, and it covers a model that an app update removes from the bundle. If the stored status is kept as the source, a narrower fix is to add rows whose `priced_model` is not a bundled model and has no current override.

### N1. `pricing:get` reads and parses `settings.json` about five times per call (still applies)

`handlePricingGet` → `getPricingSettings`, `costState` → `effective` → `overrides` and `getPricingSettings`, `rows` → `overrides`, `detectedModels` → `getPricingSettings`. Each call reads the file synchronously, parses the JSON and runs `sanitizeOverrides`, on the main thread. It is cheap today. Read the settings once per handler and pass them down. `setRates` also runs the full `detectedModels` GROUP BY on every save, only to check membership. A `SELECT 1 … WHERE model = ? AND cost_status IN (…)` would do. (With normalised ids, that check now needs to compare normalised values, so caching the detected list per call may be simpler.)

### N2. New: per-call hashing on the Overview, and repeated normalisation in `resolvePrice`

- `handleDashboardGet` now calls `pricing.costState(...)` on every dashboard load (`src/main/ipc/dashboard.ts:23`). That reads `settings.json` twice, builds the effective list and SHA-256 hashes its canonical JSON, all on the main thread, on every range change and refresh. Cache the effective hash and invalidate it in `setOverrides`, `setAppliedHash` and `clearAppliedHash`, or memoise it on the overrides object.
- `resolvePrice` now calls `normalizeModelId` (three string operations, two of them regexes) on every list entry, twice per message: once in the exact pass and once in the prefix pass (`src/shared/pricing.ts:192-197`). A recalculation runs this for every stored message. Bundled ids are already in normalised form, so normalise them once, in `validatePriceList` or `effectivePricing`. As a side benefit, `validatePriceList` could then **reject** a bundled id that is not normalised, which today would quietly break `effectivePricing`'s `overrides[m.id]` lookup.

---

## 3. Documentation findings

| # | Status at `ae59eda` | Finding |
| --- | --- | --- |
| D1 | Resolved after re-review (both links fixed) | `Derived_Cost_Implementation.md` now exists, and `src/shared/pricing.ts` and `Derived_Cost_Spec.md` now cite the right files. **Still broken:** `Pricing_Spec.md:3` links to `Derived_Cost_Plan.md`, which has been deleted, and the comment at `settings-store.ts:37` cites "Derived_Cost_Plan 4.2". Point both at `Derived_Cost_Spec.md`. |
| D2 | Superseded | With H1 and H2 fixed, the "Detected models" acceptance row can stay **Met**, but its Evidence column should add the new tests ("groups dated and tagged variants…", "treats a numeric continuation as a new version…", "applies a custom price to dated, tagged and upper-case forms…"). |
| D3 | Resolved | `Pricing_Implementation.md` §1 now documents that override keys and detected ids are normalised. Still worth adding to §3.4: a non-numeric continuation (`-latest`) still matches as a prefix and counts as `priced`. |
| D4 | Resolved after re-review (spec §7.4 and implementation §6 now say the entry stays on disk until Reset) | Spec §7.4 says an invalid rate is "ignored". Implementation §6 says "dropped at load". Neither says that it is then **erased from disk** on the next write (M1). Fix the code, or document the behaviour. |
| D5 | Resolved after re-review (spec §5 states that only price-affecting changes count) | Spec §3 says "If an app update changes a default … the row shows the new default". That is true, but because of M2 a metadata-only update also triggers the stale banner, now on two pages. State which list changes make costs out of date. |
| D6 | **New** | `ae59eda` adds an out-of-date banner to the Overview, and `Pricing_Implementation.md:9` documents it. But `Pricing_Spec.md` §5 (line 65) still says "The banner appears only on the Pricing page. The Overview does not show it". Its acceptance row (line 98) still says "on the Pricing page only … The Overview has no banner code", and cites `pricing.spec.ts` "Overview unchanged". Implementation §7, "Differences from the spec", does not list it either. Decide which is intended. If it is the new behaviour, update spec §5 and the acceptance row. Otherwise remove the banner. |

### Data check (already noted in the spec, still open)

`resources/pricing.json` must be checked against claude.com/pricing before release, as the spec's Findings say. While doing so, also confirm the two figures that stand out: Haiku 5.5 is the only model with a `longContext` rule (threshold 100,000, ×5 on input and output), and Fable 5 and Mythos 5 have a cache-read rate 4× that of their 5.1 successors.

---

## 4. Test gaps

| # | Status at `ae59eda` | Test |
| --- | --- | --- |
| 1 | **Added** | Detected → Set price → priced, using dated, `[1m]` and upper-case ids (H1). |
| 2 | **Added** | `claude-opus-5-7`, `claude-fable-5-2` and `claude-sonnet-5-6-<date>` resolve to `fallback` and the family default (H2). |
| 3 | **Added** | An invalid override survives an unrelated settings write. Overrides survive a bundle-load failure followed by `setLastSyncedAt` (M1). |
| 4 | **Added** | `pricingHash` is unchanged when only `asOf`, `source` or a label changes (M2). |
| 5 | Open | A renderer test that "Costs recalculated" renders "just now" after a recalculation finishes on an already-mounted page (L1). |
| 6 | Open | The Spec §8 Partial row: a test that swaps the bundled list for one with a changed default under an existing override. It currently holds only "by composition". |
| 7 | New | `detectedModels` with mixed `unpriced` / `fallback` rows under one normalised id returns a deterministic state (L6). |
| 8 | New | Detected `claude-new` → Set price → recalculate → Reset: `pricing:get` lists `claude-new` under `detected` as `unpriced` straight away, before any recalculation (L7). |

---

## 5. What is done well

- **Trust boundary.** `setRates` re-validates everything in main, rejects unknown fields, and accepts a non-bundled id only if it is detected or already custom. Since `ae59eda` it also normalises the id itself, so a stale renderer cannot write a key that never matches. The renderer never computes money.
- **The H1/H2 fix is thorough.** It normalises the id at all four points (detection, save, load, lookup), migrates legacy keys when they are loaded, reports collisions, and adds tests for each. It does not just patch the symptom.
- **Snapshot semantics.** `startRecalculate` takes `{ pricing, hash }` once, sends the same object to the worker and records that hash, so a price change during a run correctly brings the banner back.
- **Atomicity.** `repriceAll` resets, re-prices and rebuilds the rollup inside one transaction per session. Cancelling or failing leaves earlier sessions new and later ones old, never mixed, which is exactly what the spec promises.
- **NULL discipline.** `priceMessage` returns `null` for unknown or incomplete input. Since `ae59eda`, the rollup and dashboard keep `unpriced` and `incomplete` separate.
- **Concurrency.** Sync and recalculation share the runner's `active` lock and both respect `isResetting`. Consent is checked again during the run on each progress message.
- **Copy and UX.** The banner text matches the spec exactly. The button reads "Waiting for sync to finish" during a sync. Reset all is confirmed, and Recalculate correctly is not.

---

## 6. Recommended order (updated)

1. ~~**M1**~~ and ~~**M2**~~: done (see section 0, "M1/M2 fix"). **N2** (caching the hash) is still worth doing, now that the Overview computes it on every load.
2. **D6**: settle whether the Overview banner is intended, and update the spec to match.
3. **L6 + L7**: work out detected models from the current effective prices.
4. The Low items (L1 to L5) and the rest of the docs. Then update the Spec §8 acceptance table and run `graphify update .`.
