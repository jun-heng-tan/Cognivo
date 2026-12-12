# Pricing: specification

Intent: what the Pricing page should do. Principles: [Principles.md](Principles.md). How cost is calculated and stored: [Derived_Cost_Spec.md](Derived_Cost_Spec.md). What the code does today: [Pricing_Implementation.md](Pricing_Implementation.md), which wins where the two differ.

## 1. Concept

Cognivo estimates cost from token counts multiplied by a **price list**. The Pricing page shows the prices in use and lets the user change them.

- **Menu:** "Pricing", in the **Setup & control** group, after Sources & sync.
- **Provider sections:** prices are grouped by AI provider. The only section today is **Claude**. As in [Sources_Spec.md](Sources_Spec.md), the page states that other AI providers are planned.
- **Default prices** ship with the app (`pricing.json`) and change only when the app is updated. The page shows their "as of" date and links to the published source (claude.com/pricing).
- **Custom prices** are the user's own values. They are stored in Cognivo's settings on this device, never in the database, and they win over the defaults.
- The page states that all figures are **estimates at API list prices**, and that Pro and Max subscribers do not pay these amounts.

## 2. Price table (Claude section)

One row per model in the default price list, followed by any **detected models** (section 4).

Each row shows:

- the model name and its model id;
- five **token rates**, in US dollars per million tokens:

  | Token type | Meaning |
  |---|---|
  | Input | New input tokens |
  | Output | Generated tokens, thinking included |
  | Cache write (5 min) | Input written to the 5-minute cache |
  | Cache write (1 hour) | Input written to the 1-hour cache |
  | Cache read | Input read from the cache |

- a source marker: **Default** or **Custom**. A Custom rate also shows the default value it replaces.

Read-only, below the table: the **pricing rules** taken from the default list, which cannot be edited. They are the long-context premium (threshold and multipliers, per model where they apply), the fast-mode multiplier, the per-request web search fee and the data-residency multiplier.

Currency is US dollars only.

## 3. Editing prices

- **Only the five token rates can be edited.** The pricing rules in section 2 always come from the default list.
- The user edits one model at a time. Edits take effect only on **Save**; **Cancel** discards them.
- **Validation on Save:** every rate is a number of at least 0 with at most 4 decimal places. An empty field is invalid. 0 is allowed: it is an explicit choice, unlike an unknown price, which is never treated as $0. An invalid field blocks Save and names the problem.
- **Reset** (per model) removes that model's custom rates. **Reset all prices** removes every custom rate after a standard confirmation: "Reset all prices to the defaults? Your custom prices will be removed. Costs change after you recalculate."
- **Saving or resetting never recalculates costs.** It makes the stored costs out of date (section 5).
- If an app update changes a default rate the user has customised, the custom rate still wins. The row shows the new default next to it.

## 4. Detected models

A **detected model** is a model id found in the user's imported data that the default list does not price exactly. It appears with one of two states:

| State | Meaning | Shown as |
|---|---|---|
| **Unpriced** | No match at all. Its usage has no cost and is excluded from cost totals. | "Unpriced: usage from this model has no cost", with the number of requests affected |
| **Using family price** | Priced with its model family's rate (for example an unknown `opus` id priced as the default Opus model). | "Using <model> prices", with the number of requests affected |

- Both states offer **Set price**, which opens the same editor as section 3. All five rates are required for an unpriced model.
- Once saved, the model becomes a normal row marked **Custom**. **Reset** removes the custom price, and the model returns to Unpriced or Using family price.
- The user cannot type in arbitrary model names. Only detected models can be added.
- Detected models come from stored data, so they are shown only while consent is granted.

## 5. Recalculating costs

Stored costs are calculated with the prices in effect when they were last calculated. When the current prices differ from those (after a Save, a Reset, or an app update with new defaults), costs are **out of date**. Only a change that affects price counts. An app update that changes only the "as of" date, the source link or a model name does not make costs out of date.

- While costs are out of date, the Pricing page shows an **info banner** with a **Recalculate costs** button. The banner appears only on the Pricing page. The Overview does not show it.
- Banner text: "Prices have changed. Costs shown elsewhere in Cognivo still use the previous prices. Recalculate costs to apply the new prices to all stored usage. This uses token counts already stored in Cognivo, including sessions Claude has since removed. It does not read or change Claude's files, and it deletes nothing. Past cost figures will change."
- Recalculating is **not destructive**, so there is no confirmation dialog.
- **During recalculation:** the button shows progress, and Sync now is unavailable until it finishes. A sync that is already running must finish first. The button says "Waiting for sync to finish" and is disabled. The rest of the app stays usable, and the Overview shows the previous costs until recalculation is complete.
- Recalculation uses the prices **as they were when it started**. If the user changes prices during it, the banner appears again when it ends.
- **Usage synced while costs are out of date** is costed at the new prices straight away. Only earlier usage waits for recalculation.
- If recalculation fails, the banner stays with a short error and the button can be used again. Stored costs are either all old or all new for each session, never half-applied.
- When it finishes, the banner disappears and the page shows "Costs recalculated <time>".

## 6. Consent

- The price table, editing and reset **work without consent**. Prices are not usage data.
- Detected models and **Recalculate costs** need consent, because they read stored data. Without consent, the banner still says that prices have changed, but the button is disabled with "Grant consent in Data & privacy to recalculate". The main process checks consent as well, not only the renderer.

## 7. Edge cases and rules to preserve

1. A model with no price is never costed at $0. Its usage shows as unpriced.
2. Custom prices survive Delete database and app updates. They are removed only by Reset.
3. After Delete database there is nothing stored to recalculate. The next sync costs new usage at the current prices, and costs are not marked out of date.
4. If the settings file holds an invalid custom rate (hand-edited or corrupted), that rate is ignored, the default is used, and an error code is logged. The page shows the model as Default. The entry stays in the settings file until Reset for that model, or Reset all prices, removes it. Saving other settings never removes it.
5. If the bundled price list cannot be read, the page shows "Prices could not be loaded" and costs show as unavailable everywhere, never as $0. Custom prices are kept and apply again once the list loads.
6. The page never shows message content or file paths.

## 8. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| "Pricing" appears under Setup & control. Its Claude section lists every default model with its five rates, its source marker, and the read-only pricing rules. | Met | `Pricing.test.tsx` "lists Pricing in Setup & control after Sources & sync", "shows rows with five rates, markers, intro and rules"; `domains/pricing/operations.test.ts` "returns the price table and rules without consent; detected is null". Code: `nav.ts`, `PriceTable.tsx`, `PricingRules.tsx`, `pricing/service.ts:rows/rules`. The shipped list has no data-residency multiplier, so that rule has nothing to show. |
| Only the five token rates can be edited. Save validates (number ≥ 0, ≤ 4 decimal places, not empty), Cancel discards, and Reset and Reset all (with confirmation) remove custom rates. | Met | `Pricing.test.tsx` "blocks Save on empty, negative and over-precise values", "Cancel discards edits", "resets one model without confirmation", "resets all prices after confirmation"; `domains/pricing/operations.test.ts` "reports validation error codes and writes nothing", "resetModel and resetAll restore the defaults and the hash"; `pricing.spec.ts` "custom price, stale banner, recalculate and reset". Code: `PriceEditor.tsx`, `rates.ts:validateRate`, `pricing/service.ts:setRates`. |
| Custom prices are stored in settings, never in the database, and survive Delete database and app updates. A custom rate wins over a changed default, and the row shows the new default. | **Partial** | Stored in `settings.json`: `settings-store.test.ts` "sets and clears the applied hash, keeping overrides"; survives Delete database: `applied-hash.test.ts` "a database reset clears the hash and keeps the overrides"; survives restart: `pricing.spec.ts` "a custom price persists across a restart"; wins over the default: `pricing.test.ts` "overrides only the given fields of a bundled model"; row shows the default next to a custom rate: `Pricing.test.tsx` "(default $5.00)". Never erased by an unrelated settings write: `settings-store.test.ts` "keeps an invalid override on disk across unrelated writes", `settings-store-bundle-failure.test.ts` "uses no custom prices but keeps them on disk across writes", `domains/pricing/operations.test.ts` "a save or reset of one model keeps an unrelated invalid override on disk", `pricing.spec.ts` "an invalid custom price in settings.json is ignored and survives a sync". Code: `settings-store.ts` (`rawOverrides`, `setOverride`, `removeOverride`, `clearOverrides`). No test installs an app update that changes a default under an existing override; it holds by composition (`effectivePricing` merges overrides over the bundled list on every read). |
| Detected models appear as Unpriced or Using family price, with request counts. Set price requires all five rates for an unpriced model. Arbitrary model names cannot be added. | Met | `domains/pricing/operations.test.ts` "lists detected models with consent and excludes custom-priced ones", "a non-bundled model must be detected and supply all five rates"; `Pricing.test.tsx` "shows detected models and requires all five rates for a new price". Code: `domains/pricing/operations.ts:detectedModels`, `service.ts:setRates`, `DetectedModels.tsx`. |
| Saving or resetting never recalculates. Out-of-date costs show the info banner with the exact text in section 5, on the Pricing page only. A list change that affects no price does not make costs out of date. | Met | `Pricing.test.tsx` "saves only the rates that differ from the default and never recalculates", "shows the exact banner text only when costs are out of date", "does not show the banner when costs are current"; `domains/pricing/operations.test.ts` "a partial save for a bundled model changes the hash and makes costs stale"; `pricing.spec.ts` (banner after save, Overview unchanged). Price-affecting fields only: `pricing.test.ts` "ignores asOf, source, labels and model family, so they never make costs stale", "changes when any price-affecting field changes". Code: `RecalculateBanner.tsx`, `service.ts:costState`, `shared/pricing.ts:canonicalPricingJson`. The Overview has no banner code. |
| Recalculation re-prices all stored usage without reading Claude's files, blocks Sync now while it runs, waits for a running sync, uses the prices it started with, and leaves each session all-old or all-new on failure. | Met | `reprice.test.ts` "changes every message and rollup cost with a changed price list", "cancel after N sessions leaves earlier sessions new and later ones old", "a failure rolls back that session only; earlier sessions keep new prices"; `import-runner.test.ts` "is busy during a sync and start() is refused during a recalculation", "reports progress and calls onRecalculated with the snapshot hash", "does not call onRecalculated when cancelled or failed"; `import-worker.test.ts` "a reprice job reports progress and done"; `Pricing.test.tsx` "shows progress while a recalculation runs and disables Sync now", "disables recalculation while a sync runs"; `pricing.spec.ts`. Code: `reprice.ts`, `import-runner.ts:startRecalculate`. "Waits" is a disabled button, not a queued job. |
| Without consent: prices can be viewed and edited, detected models are hidden, and recalculation is disabled and refused by the main process. | Met | `domains/pricing/operations.test.ts` "returns the price table and rules without consent; detected is null", "requires consent, checked in main", "without consent a detected model cannot be added (detected ids are unreadable)"; `Pricing.test.tsx` "hides detected models when they are null (no consent)", "disables recalculation without consent and says why"; `import-runner.test.ts` "refuses without consent, without pricing and while resetting". Code: `domains/pricing/operations.ts:hasConsent`. |
| An unknown model is never costed at $0. An invalid custom rate falls back to the default, is logged, and stays in the settings file until Reset. | Met | `pricing.test.ts` "reports unpriced with NULL cost for an unknown model, never 0", "drops negatives, NaN, strings, more than 4 decimals and unknown keys"; `reprice.test.ts` "cost is NULL when no message in the bucket is priced"; `dashboard.test.ts` "an unpriced-only range gives null with reason unpriced"; `settings-store.test.ts` "cleans invalid overrides on load, logs the drop, keeps valid ones", "keeps an invalid override on disk across unrelated writes", "removeOverride removes every stored key for the model, including invalid ones". Code: `shared/pricing.ts:priceMessage/sanitizeOverrides`, `settings-store.ts` (`pricing.override_invalid`). |

### Findings (not fixed)

- `resources/pricing.json` rates come from the Claude API reference cached 2026-10-06 and must be checked against claude.com/pricing before release. `inferenceGeoMultiplier` is empty and Opus 4.8 has no fast multiplier because no verified figure exists.
