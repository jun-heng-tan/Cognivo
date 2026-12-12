# Derived cost: specification

Intent: how Cognivo works out what Claude usage costs. Principles: [Principles.md](Principles.md). Viewing and changing prices: [Pricing_Spec.md](Pricing_Spec.md). What the code does today: [Derived_Cost_Implementation.md](Derived_Cost_Implementation.md), which wins where the two differ.

## 1. Concept

Every cost figure in Cognivo is **derived**: token counts from Claude's history multiplied by a price list. Claude Code's own cost records (`cost-state`) are not used for cost, because Claude Code does not write them reliably.

- **What it means for the user:** the figure is what the usage would cost at **API list prices**. It is an estimate. Pro and Max subscribers do not pay these amounts. The UI says this wherever spend is explained.
- **Certainty label:** every cost carries the label **Derived** (estimated from token usage at API list prices), never Measured.
- **Coverage:** every session and every message that has token usage, including sessions still running and sessions Claude has since deleted from its own files.
- **Local only:** the calculation runs on the device. Nothing is sent anywhere.

## 2. What is priced

Each Claude API response in the history is one priced unit (a **request**). Its cost is built from:

| Part | Rate used |
|---|---|
| Input tokens | Input |
| Output tokens (thinking included) | Output |
| Cache writes kept 5 minutes | Cache write (5 min) |
| Cache writes kept 1 hour | Cache write (1 hour) |
| Cache reads | Cache read |
| Web searches | A fixed fee per search |

Pricing rules from the price list adjust the rates:

- **Long context:** for models that have a long-context premium, a request whose prompt (input plus cache reads and writes) exceeds the model's threshold is charged at the higher rates for the whole request. The input multiplier applies to all input-side rates; the output multiplier to output.
- **Fast mode:** a request made in fast mode is charged the model's fast-mode multiple, where the model has one.
- **Data residency:** a request run in a region with a surcharge is charged that multiple, where the price list defines one.

Rules for missing detail:

- When the history does not split cache writes into 5-minute and 1-hour parts, all cache writes are charged at the 5-minute rate.
- A missing cache-read count counts as zero.
- If a request has no input or no output token count, it is **incomplete**. It gets no cost, and it is never guessed.

Cost is calculated in whole micro-dollars (millionths of a dollar), rounded once per request.

## 3. The price list

- **Default prices** ship with the app and change only with an app update. **Custom prices** set on the Pricing page win over the defaults. See [Pricing_Spec.md](Pricing_Spec.md).
- **One price per model, current only.** All history is priced at today's prices. A price change applies to past usage once the user recalculates (section 5).
- **Matching a request to a price.** Model names are compared without case, a date suffix or a context-size tag such as `[1m]`, on both the request and the price list (default and custom):
  1. the exact model name;
  2. otherwise the longest listed model name it starts with, followed by `-`, when what follows is not a number (`claude-opus-5-5-latest` takes the `claude-opus-5-5` price). When what follows is a number, it is a different version of the model (`claude-fable-5-2` is not `claude-fable-5`), so this step does not apply;
  3. otherwise its **model family** (for example any unknown `opus` model gets the default Opus price). These requests are marked **Using family price** on the Pricing page;
  4. otherwise it is **unpriced**.
- Claude Code's local placeholder messages (model `<synthetic>`) are not API responses. They are not imported as requests and are never priced or counted.
- **Unpriced usage is never costed at $0.** It has no cost, is left out of cost totals, and is counted so the UI can say some usage is missing from the figure.

## 4. Where cost is shown

- **Overview:** total spend, spend over time, spend by project and spend by model (with average per session) all come from the same derived figures, so they add up.
- **Time buckets** use the hour each request was made. There is no spreading of a session's total over its hours.
- **No data is not zero.** A total or model row with no cost shows "not available" with the first reason that applies: *no usage* (nothing in the range), *unpriced model* (some usage has no price), *missing token counts* (some requests are incomplete), or *prices not loaded* (usage exists but nothing was priced, for example because the default price list did not load).
- **Unpriced notice:** when part of the usage in view is unpriced, the Overview says "Some usage is from models without a price and is not included." with a link to the Pricing page.
- **Incomplete notice:** when part of the usage in view is incomplete, the Overview says "Some requests were missing token counts and are not included." It does not link to Pricing, because a price cannot fix it.
- **Out-of-date notice:** when prices have changed since stored costs were calculated, the Overview shows a banner saying so, with an action that opens the Pricing page to recalculate.
- **Stored data summary** (Data & privacy) shows the number of **sessions with unpriced usage** (unpriced model only; incomplete requests are not counted).

## 5. When cost is calculated

- **During every sync.** New requests are priced as they are imported, at the prices in effect when the sync started.
- **When a request grows.** Claude Code may write the same response more than once while it streams. Cognivo keeps the largest value of each token count, whichever order the copies arrive in, and prices the request again. A partial count read mid-stream is never kept. A later copy that first supplies the model, the speed (fast mode) or the region is also priced again.
- **When prices change**, stored costs are out of date until the user chooses **Recalculate costs** on the Pricing page ([Pricing_Spec.md](Pricing_Spec.md) section 5). Recalculation re-prices every stored request from the token counts Cognivo already holds. It never reads Claude's files, and each session's costs change all at once.
- **If the default price list cannot be loaded**, no cost is calculated. Costs show as not available everywhere, never as $0. They are calculated at the next sync once the list loads.

## 6. Consent and privacy

- Costs are calculated only during a sync or a recalculation, and both need consent. Without consent nothing is priced.
- Pricing uses token counts and model names only. No message content is read for cost.
- Prices are settings, not data: they are never stored in the database.

## 7. Edge cases and rules to preserve

1. An unknown cost is never shown or stored as 0.
2. A session without any `cost-state` record still has a full cost.
3. Duplicate copies of one response are counted once, at their largest values.
4. Deleting a session (Retention or Delete database) removes its cost with it. Custom prices are kept.
5. `cost-state` records are still read for API duration and lines added and removed, never for cost.
6. Background calls Claude Code makes that never appear in the history cannot be priced, so the figure can read slightly low.

## 8. Not in scope

- Prices that change over time (effective dates).
- Pricing by service tier. It is stored but not priced.
- Comparing the estimate with Claude Code's own figure or with billing data.
- Showing actual billed amounts for subscribers.

## 9. Acceptance

Status: **Met** or **Partial**. Evidence names tests and code as of the last acceptance run.

| Criterion | Status | Evidence |
|---|---|---|
| Every request with token usage is priced from its token counts. A session with no `cost-state` record shows cost. `cost-state` is never read for cost. | Met | `dashboard.test.ts` "a session with no cost-state record still shows its derived cost"; `parser.test.ts` "reads only duration, lines and start time from cost-state, never cost"; `importer.test.ts` "merges cost-state duration and lines with MAX, ignoring NULL and ignoring cost"; `pricing.spec.ts` "custom price, stale banner, recalculate and reset" (Overview spend after sync). Code: `shared/pricing.ts:priceMessage`, `analysis-engine/price-messages.ts`. |
| Each token type is charged at its own rate. Missing 5m/1h split falls back to the 5-minute rate; a missing cache read counts as zero; long-context, fast-mode, data-residency and web-search rules apply as in section 2; cost is rounded once. | Met | `pricing.test.ts` `priceMessage` block: "prices the 5m and 1h cache writes at their own rates", "uses the aggregate cache write at the 5m rate when the split is missing", "treats a NULL cache read as zero", "applies the Haiku 5.5 long-context multipliers only above the threshold", "counts cache read and writes toward the long-context threshold", "multiplies token cost in fast mode only when the model supports it", "applies the inference geo multiplier when present", "adds the web search fee in micro-dollars, after the multipliers", "rounds once to an integer". |
| Requests match by exact name, then longest prefix ending at `-` with a non-numeric continuation, then family (marked Using family price). Names are normalised on both sides, so a custom price for a dated or tagged id applies. An unknown model is unpriced, never $0. A request missing input or output is incomplete with no cost. `<synthetic>` placeholders are not imported. | Met | `pricing.test.ts` `resolvePrice` block (exact after normalisation, longest prefix, "treats a numeric continuation as a new version and uses the family price", "keeps the prefix price for a non-numeric continuation", "only matches a prefix that ends at a hyphen", family fallback, unknown or empty); "applies a custom price to dated, tagged and upper-case forms of its model"; "keys overrides by normalised id; the later of two colliding keys wins"; "reports unpriced with NULL cost for an unknown model, never 0"; "reports incomplete with NULL cost when input or output is NULL"; "labels a family match as fallback"; `domains/pricing/operations.test.ts` "groups dated and tagged variants under one normalised id, and saves that id"; `parser.test.ts` "skips <synthetic> assistant records"; `pricing.spec.ts` (e2e) "a dated unknown model is detected once, priced by a custom price, and costed after recalculating". Code: `shared/pricing.ts:resolvePrice`, `sanitizeOverrides`, `main/pricing/service.ts`, `main/ipc/pricing.ts:detectedModels`, `importer/parser/index.ts`. |
| Duplicate copies of a streamed response keep the largest token counts in either order, within one file and across syncs, and the request is priced again; a copy that first supplies model, speed or region is also priced again. | Met | `importer.test.ts` "keeps the larger output_tokens: partial then full, in one file", "full then partial, in one file", "across two import runs, either order", "resets cost_status only when a token value changes", "resets cost_status when a duplicate first fills speed, inference_geo or model". Code: `importer/import.ts` (`MAX_MERGED_COLUMNS`, `PRICE_INPUT_CHANGED`). |
| Overview figures come from per-hour derived cost and add up; a missing cost is not available with the right reason (no usage, unpriced model, missing token counts, prices not loaded), on the total and on each model row, never zero; unpriced and incomplete counts are reported separately; labels are Derived. | Met | `dashboard.test.ts` "hourly points equal the rollup cost and daily points add up to the headline", "buckets without cost are null, never zero", "a model with no priced usage has null cost; the headline excludes it", "an unpriced-only range gives null with reason unpriced", "an incomplete-only range gives null with reason incomplete, per row too", "usage that was never priced (no price list) gives reason pricing_unavailable", "each model row carries its own reason; priced rows have none", "sums unpriced and incomplete counts separately and counts only sessions with a priced cost", "empty database returns nulls with reasons, not zeros"; `usage-rollup.test.ts` "sums priced and fallback cost, and counts unpriced and incomplete separately"; `reprice.test.ts` "cost is NULL when no message in the bucket is priced". Code: `dashboard/dashboard.ts:costReason`, `analysis-engine/usage-rollup.ts`. |
| The Overview states that spend is an estimate at API list prices, shows the unpriced notice with a link to Pricing when usage is unpriced, the incomplete notice when requests are incomplete, and the out-of-date banner when prices changed. | Met | `sections.test.tsx` "states that spend is an estimate at API list prices", "shows the unpriced notice with a working Pricing link only when usage is unpriced", "explains incomplete usage without blaming prices or linking to Pricing", "shows each row's own reason for a missing cost"; `Dashboard.test.tsx` "shows an out-of-date costs banner only when costs are stale", "the stale banner action opens Pricing"; `dashboard.test.ts` "reports costsStale from the pricing service, checking for stored messages"; `pricing.spec.ts` (e2e) "custom price, stale banner, recalculate and reset" (Overview banner, Open Pricing, cleared after recalculating). Code: `features/dashboard/sections/SpendByModel.tsx`, `features/dashboard/Dashboard.tsx`, `main/ipc/dashboard.ts`. |
| The stored data summary counts sessions with unpriced usage. | Met | `summary.test.ts` "counts sessions with unpriced messages once each, not incomplete or fallback ones". Code: `store/summary.ts`. |
| Recalculation re-prices all stored usage from stored tokens, without reading Claude's files, and each session changes all at once (also on cancel or failure). | Met | `reprice.test.ts` "changes every message and rollup cost with a changed price list", "cancel after N sessions leaves earlier sessions new and later ones old", "a failure rolls back that session only; earlier sessions keep new prices"; `import-worker.test.ts` "a reprice job reports progress and done, and prices stored messages". Code: `analysis-engine/reprice.ts`. |
| If the price list cannot be loaded, costs stay not available (never $0) and are priced at the next sync with a valid list. | Met | `reprice.test.ts` "null pricing leaves costs NULL and does not flag sessions as incomplete", "a session with NULL cost_status is picked up even when untouched"; `load.test.ts` (bundled file validates). Code: `main/app/index.ts:getPricing`, `analysis-engine/recompute-stale.ts`. |

### Findings (not fixed)

- The default rates in `resources/pricing.json` come from the Claude API reference cached 2026-10-06. They must be checked against claude.com/pricing before release. No data-residency surcharge or Opus 4.8 fast-mode multiple is listed, so those requests are charged standard rates.
- Low-severity items from [Derived_Cost_Review_2026-11-21.md](../reviews/Derived_Cost_Review_2026-11-21.md) remain open: L1 (a partial 5m/1h split drops the rest of the aggregate cache write), L2 ("no activity" copy in Spend by project when activity is unpriced), L3 (UTC hour rollup in time zones with a non-whole-hour offset), L4 (sync pricing, metrics and rollup are separate transactions) and L5 (rollup bucket key literal).
