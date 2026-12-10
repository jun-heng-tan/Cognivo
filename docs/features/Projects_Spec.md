# Projects: specification

Intent: what the Projects page should do. Principles: [Principles.md](Principles.md). Related: [Sessions_Spec.md](Sessions_Spec.md) (where a session's project is set), [Usage_Rollup_Implementation.md](Usage_Rollup_Implementation.md) (where cost and tokens come from). There is no implementation document yet; when one exists it wins where the two differ.

Status: **Draft**, agreed through a design interview on 2026-12-07.

## 1. Purpose and scope

The Projects page answers one question: **where did the money and time go on a project, and was it worth it?**

- **Claude Code sessions only**, as in Sessions.
- A new **Projects** item in the sidebar, with a **list** and a **project detail** that opens from it. The detail is a sub-view of Projects, not a separate sidebar item. **Back** returns to the list with its range, sort and search unchanged.
- The page is **read-only**. Projects are still created, renamed and deleted in Settings → Labels, and a session's project is still set in Sessions.
- **No new stored data and no migration.** The page reads the existing project label, sessions and usage rollup.
- Out of scope in v1: see section 10.

## 2. Key terms

- **Project:** the existing per-session label (Sessions_Spec section 5). By default it is the last segment of the session's working folder; the user can change it. A session has exactly one.
- **Range:** the date range chosen on the page. It uses the Overview's presets and default, and applies to both the list and the detail.
- **Previous period:** the range of the same length that ends the moment the selected range starts.
- **Unused project:** a project name with no sessions, kept because the user added it in Labels.
- **Unknown project:** the project of sessions whose working folder is not known.

## 3. Privacy and storage

1. Nothing new is stored. The page and its CSV export are computed from stored figures.
2. **No conversation text** appears on the page or in the export. The session title (user-editable) and the project, task, task type and tag names (user data) may appear.
3. Numbers cover only sessions still stored. Retention and Delete database remove them (section 9).

## 4. Projects list

A sortable table, one row per project, for the selected range.

| Column | Meaning |
|---|---|
| Project | Name. "Unknown" and "Unused" are labelled, not hidden. |
| Cost | Estimated cost (section 6.1). |
| vs previous | Change in cost against the previous period, for example "▲ 23%" (section 7.2). |
| Tokens | Total tokens. |
| Sessions | Sessions with usage in the range. |
| Active days | Days with usage in the range. |
| Last activity | Most recent usage of the project, whatever the range. |
| Avg rating | Mean rating of rated sessions, with "n of m rated" in the tooltip. Empty when none are rated. |

- **Default sort:** cost, highest first. Every column can be sorted.
- **Search** by project name.
- A project with no usage in the range shows dashes, never zeros.
- The list's cost for a project **equals** the Overview's "Spend by project" figure for the same range.
- **Export** button: section 8.

## 5. Project detail

Opens by clicking a list row. The header shows the project name, the range selector and the Export button.

### 5.1 Headline metrics

Cost (with change versus the previous period), tokens (input, output, cache read, cache write), sessions, active days, first and last activity, average cost per session, average rating (with "n of m rated"), error rate, cache hit rate (section 7.1), cost per active hour and cost per 100 lines changed (section 7.3).

### 5.2 Sections

1. **Cost over time:** daily buckets in the user's local time zone, as on the Overview, with the model split in the tooltip. Only a custom range under two days uses hourly buckets, because the rollup is hourly.
2. **Cost by model:** cost, share, tokens, cache hit rate and effective cost per million tokens for each model.
3. **By task:** sessions, cost, tokens and average rating for each task, with a **None** row for sessions without a task. Each session has at most one task, so these rows add up to the project total.
4. **By task type** and **By tag:** the same columns, each with a **None** row. A session can have several task types or tags and counts in each, so the rows can add up to more than the project total. A note on both tables says so.
5. **Most expensive sessions:** the top 5 by cost, each opening the session.
6. **Skills:** the top 5 by number of uses, with attributed cost where Sessions_Spec section 7.5 can compute it.
7. **Subagents:** the types used, with counts.
8. **Sessions:** the project's sessions as in the Sessions list.

Clicking a row in the task, task type or tag tables, or a skill, opens the Sessions list filtered to that project and that value, using the existing Sessions filters. No new filter logic is added.

## 6. Metric definitions

### 6.1 Cost, tokens, sessions and days

- **Cost and tokens** come from the hourly usage rollup, so they match the Overview. A response belongs to the range by its hour.
- **Sessions** counts sessions with usage in the range. **Active days** counts local-time days with usage.
- **Cost reliability** follows the Overview. When a cost is partial or missing (an unpriced model, or missing token counts) it is shown with the existing reason text and never as a silent 0.

### 6.2 Average rating

The mean of the ratings of rated sessions only. Unrated sessions are not counted as 0.

## 7. Added metrics and why they are useful

### 7.1 Cache hit rate

**Definition:** cache read tokens divided by the sum of input, cache read and cache write tokens. Shown per project and per model. Empty when the token counts are missing.

**Why:** Cached tokens cost far less than uncached ones, so cache hit rate is the clearest reason one project costs more than another of similar size. It points to concrete habits: very long sessions, many short ones that never reuse a cache, or a model switch. The data is already stored, so it costs nothing extra. Grafana's Claude Stats plugin defines it this way, and Coralogix shows it per model with effective cost per million tokens.

### 7.2 Change versus the previous period

**Definition:** `(cost this range − cost previous period) / cost previous period`, shown on the list and the detail header, as a percentage with an arrow.

- Not shown when the previous period has no cost, or when the range is "All time" (there is no earlier period).
- Not shown when either figure is partial, to avoid a misleading comparison. The tooltip says why.

**Why:** A total only says how much was spent. The change says whether a project is heating up or cooling down, so the user sees a cost problem early and can tell which projects to open. Several local Claude Code dashboards offer the same comparison.

### 7.3 Cost per active hour and cost per 100 lines changed

**Definitions:**
- **Cost per active hour:** cost divided by measured API duration, in hours.
- **Cost per 100 lines changed:** cost divided by (lines added + lines removed) / 100.

Both use sessions started in the range, with their own cost, so that cost and the measure cover the same sessions. This can differ slightly from the range's cost in 6.1 for sessions that straddle the range boundary. Empty when the measure is missing or zero.

**Why:** Total cost does not say whether the money bought anything. These two give a rough unit price: what an hour of Claude working cost, and what a change of a given size cost. They let the user compare projects of different size and spot a project where spend is high but little changed. Lines changed is only a rough signal, because AI can inflate line counts, so it is shown beside the cost and never as a score or a rating.

## 8. CSV export

The exact columns are fixed when implementation starts and documented in the implementation document. The rules below apply now.

- **List export:** one row per project for the selected range.
- **Detail export:** one row per session of the project in the selected range.
- **Columns:** fixed names and a fixed order, so the files map cleanly into other tools. Cost is a plain USD number, dates are ISO 8601, and token counts are integers.
- **Unknown values are left empty, never 0.** A separate `cost_status` column carries the reason when the cost is partial or missing.
- Includes the key metrics of sections 4 and 5.1 and the project, task, task type and tag names.
- **No conversation text.**
- The export respects the current range and any search or filter.

## 9. Data lifecycle and states

- Numbers come only from stored sessions, so retention and Delete database remove them.
- The page **refreshes when a sync finishes**.
- If the project is **renamed or deleted in Labels** while its detail is open, the detail shows "This project no longer exists" with a link back to the list.
- **No sessions at all:** an empty state points to Sources and sync.
- **Sessions, but none in the range:** a message says so and offers to widen the range.
- A project with no usage in the range shows dashes, not zeros.

## 10. Deferred (not in v1)

- **Budgets and alerts.** Not needed.
- **Managing projects from this page** (rename, archive, delete, merge). This stays in Settings → Labels.
- **Project description and an archived flag.** No stored fields are added in v1.
- **Session health panel:** counts of correction prompts, churned files and similar signals per project. Postponed until this feature is in use.
- **Sparkline and share-of-spend bar in the list rows**, and a month-end cost forecast.
- **Folder rules and merging projects**, including merging folders that were renamed or moved by their git identity (as ccupp does). Also deferred in Sessions_Spec section 9.
- **Cost per commit or per merged PR.** It needs git history, a new data source and a privacy decision.
- Team or developer comparison.

## 11. Acceptance criteria

| Criterion | Status |
|---|---|
| A Projects item in the sidebar opens a list with the columns in section 4, sorted by cost (highest first), with name search. | Not started |
| A project's cost, tokens and sessions on the list equal the Overview's figures for the same range. | Not started |
| Unused and Unknown projects appear and are labelled. A project with no usage in the range shows dashes, not zeros. | Not started |
| Clicking a project opens the detail with the headline metrics and sections in section 5. Back returns to the list with range, sort and search unchanged. | Not started |
| The task table adds up to the project total. The task type and tag tables carry the multi-label note and a None row. | Not started |
| Clicking a row in the breakdown tables opens the Sessions list filtered to that project and value. | Not started |
| Cache hit rate, change versus the previous period, and cost per active hour and per 100 lines follow section 7, including the cases where they are hidden or empty. | Not started |
| A partial or missing cost shows its reason and is never a silent 0, on the page and in the CSV. | Not started |
| The list and the detail export a CSV that follows section 8 and contains no conversation text. | Not started |
| The page refreshes after a sync. A project deleted in Labels while open shows "This project no longer exists". Empty states follow section 9. | Not started |

## 12. References

Ideas are adapted, not copied. Several of these are vendor or personal blog posts, so they show what exists and are not evidence that a metric is right.

**Per-project Claude Code cost tools**
- ccusage, per-project grouping and per-model breakdown: <https://www.mintlify.com/ryoppippi/ccusage/features/daily-reports>
- ccost, per-project cost with CSV and HTML output: <https://pkg.go.dev/github.com/zulerne/ccost>
- ccupp, per-project efficiency metrics and merging by git identity: <https://pypi.org/project/ccupp/>
- spendbar, per-project by model tables and share of spend: <https://github.com/Storybloq/spendbar>

**Dashboards (cache hit rate, trends, per-session cost)**
- Grafana Claude Stats plugin: <https://grafana.com/grafana/plugins/timurdigital-claudestats-app/docs/features/overview/>
- Coralogix Claude Code dashboard: <https://coralogix.com/docs/user-guides/ai/code-agents/claude-code/index.md>
- Local analytics dashboard write-up: <https://dev.to/yahav10/i-built-a-local-analytics-dashboard-for-claude-code-heres-what-i-learned-about-my-ai-coding-1h0f>
- ccmeter, cache hit rate trend and cost forecast: <https://dev.to/gentic_news/ccmeter-the-open-source-dashboard-that-reveals-exactly-why-your-claude-35oe>

**Cost and ROI of AI coding**
- Cost per merged PR (deferred idea): <https://getunblocked.com/blog/cost-per-merged-pr>
- Swarmia AI impact and ROI: <https://help.swarmia.com/features/ai-tools/ai-impact-roi>
- Per-repo spend tagging at Databricks: <https://answers.databricks.com/track-coding-agent-spending-per-repo-team>
- Coder spend management (budgets, not adopted): <https://coder.com/docs/@v2.38.5/ai-coder/agents/platform-controls/spend-management/>

**Reference projects in this repository** (read-only): `References/claude-usage`, `References/omnilogue`, `References/agent-beacon`.
