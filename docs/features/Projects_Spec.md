# Projects: specification

Intent: what the Projects page should do. Principles: [Principles.md](Principles.md). Related: [Sessions_Spec.md](Sessions_Spec.md) (where a session's project is set), [Usage_Rollup_Implementation.md](Usage_Rollup_Implementation.md) (where cost and tokens come from). How it is built: [Projects_Implementation.md](Projects_Implementation.md), which wins where the two differ.

Status: **Implemented**, 2026-12-12. Agreed through a design interview on 2026-12-07; sections 2, 3, 4, 5.2, 7.2, 8, 9 and 11 updated during the build (2026-12-12).

## 1. Purpose and scope

The Projects page answers one question: **where did the money and time go on a project, and was it worth it?**

- **Claude Code sessions only**, as in Sessions.
- A new **Projects** item in the sidebar, with a **list** and a **project detail** that opens from it. The detail is a sub-view of Projects, not a separate sidebar item. **Back** returns to the list with its range, sort and search unchanged.
- The page is **read-only**. Projects are still created, renamed and deleted in Settings → Labels, and a session's project is still set in Sessions.
- **No new stored data and no migration.** The page reads the existing project label, sessions and usage rollup.
- Out of scope in v1: see section 10.

## 2. Key terms

- **Project:** the existing per-session label (Sessions_Spec section 5). By default it is the last segment of the session's working folder; the user can change it. A session has exactly one.
- **Range:** the date range chosen on the page. It is the Overview's range: the same presets (Today, 7 days, 30 days, All history, Custom) and default, and changing it on either page changes both. It applies to both the list and the detail.
- **Previous period:** the range of the same length that ends the moment the selected range starts.
- **Unused project:** a project name with no sessions, kept because the user added it in Labels.
- **Unknown project:** the project of sessions whose working folder is not known.

## 3. Privacy and storage

1. Nothing new is stored. The page and its CSV export are computed from stored figures.
2. **No conversation text** appears on the page or in the export. The session title (the user's, else Claude Code's own title, as in Sessions) and the project, task, task type and tag names (user data) may appear.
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
- A project with no usage in the range shows dashes, never zeros. Its last activity is still shown.
- The list's cost for a project **equals** the Overview's "Spend by project" figure for the same range.
- **Export** button: section 8.

## 5. Project detail

Opens by clicking a list row. The header shows the project name, the range selector and the Export button.

### 5.1 Headline metrics

Cost (with change versus the previous period), tokens (input, output, cache read, cache write), sessions, active days, first and last activity, average cost per session, average rating (with "n of m rated"), error rate, cache hit rate (section 7.1), cost per active hour and cost per 100 lines changed (section 7.3).

### 5.2 Sections

1. **Cost over time:** buckets in the user's local time zone, as on the Overview: hourly for Today and a one-day custom range, daily up to 120 days, weekly beyond. Bars are split by model, with the split in the tooltip.
2. **Cost by model:** cost, share, tokens, cache hit rate and effective cost per million tokens for each model.
3. **By task:** sessions, cost, tokens and average rating for each task, with a **None** row for sessions without a task, when there are any. Each session has at most one task, so these rows add up to the project total.
4. **By task type** and **By tag:** the same columns, each with a **None** row when some sessions have no value. A session can have several task types or tags and counts in each, so the rows can add up to more than the project total. A note on both tables says so.
5. **Most expensive sessions:** the top 5 by cost, each opening the session. That session's Back returns to the Sessions list, not to the project.
6. **Skills:** the top 5 by number of uses, with attributed cost where Sessions_Spec section 7.5 can compute it. Skills are shown only: a skill row does not open anything.
7. **Subagents:** the types used, with counts.
8. **Sessions:** the project's sessions with usage in the range, newest first, each opening the session.

Clicking a row in the task, task type or tag tables opens the Sessions list filtered to that project, that value and the range's days, using the existing Sessions filters. Other Sessions filters and the search are cleared. No new filter logic is added, so **None** rows cannot be opened. Sessions filters by start date, so its counts can differ slightly for sessions that cross the range boundary.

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

- Not shown when the previous period has no cost, or when the range is All history (there is no earlier period).
- Not shown when either figure is partial, or the current cost is not available, to avoid a misleading comparison. The tooltip says why.

**Why:** A total only says how much was spent. The change says whether a project is heating up or cooling down, so the user sees a cost problem early and can tell which projects to open. Several local Claude Code dashboards offer the same comparison.

### 7.3 Cost per active hour and cost per 100 lines changed

**Definitions:**
- **Cost per active hour:** cost divided by measured API duration, in hours.
- **Cost per 100 lines changed:** cost divided by (lines added + lines removed) / 100.

Both use sessions started in the range, with their own cost, so that cost and the measure cover the same sessions. This can differ slightly from the range's cost in 6.1 for sessions that straddle the range boundary. Empty when the measure is missing or zero.

**Why:** Total cost does not say whether the money bought anything. These two give a rough unit price: what an hour of Claude working cost, and what a change of a given size cost. They let the user compare projects of different size and spot a project where spend is high but little changed. Lines changed is only a rough signal, because AI can inflate line counts, so it is shown beside the cost and never as a score or a rating.

## 8. CSV export

The exact columns are fixed in [Projects_Implementation.md](Projects_Implementation.md) section 3b.

- **List export:** one row per project for the selected range.
- **Detail export:** one row per session of the project with usage in the selected range, with its in-range figures.
- **Columns:** fixed names and a fixed order, so the files map cleanly into other tools. Cost is a plain USD number, dates are ISO 8601, and token counts are integers.
- **Unknown values are left empty, never 0.** A separate `cost_status` column carries the reason when the cost is partial or missing.
- The list file carries the metrics of section 4. The detail file carries each session's cost, tokens (total and by kind), rating and title, with the project, task, task type and tag names. Project-level rates of section 5.1 (error rate, cache hit rate, cost per active hour and per 100 lines) are not in either file; they are on the page only.
- **No conversation text.**
- The export respects the current range and search. The list file is ordered by cost, highest first, whatever the on-screen sort.

## 9. Data lifecycle and states

- Numbers come only from stored sessions, so retention and Delete database remove them.
- The page **refreshes when a sync finishes**.
- If the project is **renamed or deleted in Labels** while its detail is open, the detail shows "This project no longer exists" with a link back to the list.
- An **Unused** project opens to a detail that says no session uses it yet, with no figures.
- **No sessions at all:** an empty state points to Sources and sync.
- **Sessions, but none in the range:** a message says so and offers to widen the range, on the list and on a project's detail.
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

Status: **Met** or **Partial**. Evidence names tests as of the last acceptance run (2026-12-12: the Projects unit tests and the projects e2e specs passing). Test files are under `tests/backend/domains/projects/`, `tests/frontend/`, and `tests/e2e/projects/`.

| Criterion | Status | Evidence |
|---|---|---|
| A Projects item in the sidebar opens a list with the columns in section 4, sorted by cost (highest first), with name search. | Met | `Shell.test.tsx` "opens Projects with the shared period control and its list"; `Projects.test.tsx` "sorts by cost, highest first, by default", "searches by name ignoring case, and says when nothing matches"; `list.test.ts` "sorts cost highest first, then null cost, then no usage, then name"; `projects-list.spec.ts` "Projects list: rows, cost equals the Overview, empty range, search, open and back". |
| A project's cost on the list equals the Overview's Spend by project for the same range, and the list's sessions and tokens add up to the Overview's totals. | Met | `list.test.ts` "list cost equals Overview byProject; sessions and tokens add up to its totals" (7 days, 30 days, All history, custom); `dashboard.test.ts` "groups by Project label: two folders with one label are one row", "shows a renamed project under its new name"; `projects-list.spec.ts` (cost equals Spend by project); `detail.test.ts` "headline equals the list row" (today, 7 days, 30 days, All history, custom). |
| Unused and Unknown projects appear and are labelled. A project with no usage in the range shows dashes, not zeros. | Met | `list.test.ts` "rows without usage and kinds" (5 tests); `Projects.test.tsx` "labels Unknown and Unused projects", "shows dashes, never zeros, for a project with no usage, and its last activity"; `csv.test.ts` "leaves unknown values empty, never 0". |
| Clicking a project opens the detail with the headline metrics and sections in section 5. Back returns to the list with range, sort and search unchanged. | Met | `ProjectDetail.test.tsx` "shows five KPI cards with their footnotes", "has four tabs that switch with clicks and arrow keys, and keeps the tab after Back", "Overview: the cost chart with a legend, the model table and the efficiency figures", "lists skills read-only, with the reason for a missing attributed cost"; `detail.test.ts` "headline figures", "cost by model", "sessions and top sessions", "skills and subagents"; `Projects.test.tsx` "opens a project by click or Enter, and Back keeps sort and search"; `Shell.test.tsx` "shares the range between Overview and Projects", "keeps the Projects sort and search across pages, and the sidebar closes an open project"; `projects-detail.spec.ts`; `keyboard.spec.ts` "keyboard walk: open a project, switch its tabs and open a session". |
| The task table adds up to the project total. The task type and tag tables carry the multi-label note and a None row. | Met | `detail.test.ts` "task rows add up to the project total, with a None row last", "task type and tag rows count a session in each value, so they can exceed the total", "has no None row when every session has a value"; `ProjectDetail.test.tsx` "carries the add-up note on tasks and the multi-label note on task types and tags", "shows the None row last and it cannot be opened". |
| Clicking a row in the breakdown tables opens the Sessions list filtered to that project and value. | Met (None rows excepted, section 5.2) | `ProjectDetail.test.tsx` "opens Sessions filtered to the project, the task and the period days", "maps task type and tag rows to their filters, by Enter too", "sends no dates for All history and the custom days for a custom range", "cannot open rows of a project whose name is too long for the Sessions filter"; `Shell.test.tsx` "opens Sessions filtered from a project breakdown, and a session from the project"; `projects-detail.spec.ts` (Project, Task and Date chips, one session). |
| Cache hit rate, change versus the previous period, and cost per active hour and per 100 lines follow section 7, including the cases where they are hidden or empty. | Met | `list.test.ts` "previous period" (5 tests), "hidden change" (5 tests); `range.test.ts` (previous period bounds); `detail.test.ts` "cache hit rate is read ÷ (input + read + write), null when tokens are null or sum to 0", "uses sessions started in the range with their whole cost; leaves out missing measures", "is empty with no_measure when the measure sums to 0 or no session has it", "gives cost, share, tokens, hit rate and effective $/M per model"; `Projects.test.tsx` "shows the change with an arrow and the previous cost, or why it is hidden"; `ProjectDetail.test.tsx` "says why the change is hidden", "Overview: missing efficiency figures say why". |
| A partial or missing cost shows its reason and is never a silent 0, on the page and in the CSV. | Met | `list.test.ts` "cost reliability" (4 tests); `Projects.test.tsx` "marks a partial cost with its reason, and shows a missing cost with its reason"; `ProjectDetail.test.tsx` "names the responses left out of a partial cost", "shows Not available and the reason for a missing cost, never $0"; `csv.test.ts` "names every cost status", "leaves unknown values empty, never 0", "leaves unknown session values empty". |
| The list and the detail export a CSV that follows section 8 and contains no conversation text. | Met | `csv.test.ts` "file format" (4 tests), "values" (4 tests), "writes the same numbers as the list and the detail", "respects the search on stored projects", "contains no conversation or path text, only titles and label names"; `export.test.ts` "writes the list CSV to the chosen path and reports it", "writes the detail CSV with the project in the default name", "writes nothing when the dialog is cancelled", "answers not_found without opening the dialog"; `ProjectExport.test.tsx` "exports the list for the range and the search, then confirms the file", "exports the project for the range and confirms the file"; `projects-export.spec.ts` "Projects export: list with search, a project, and cancel". |
| The page refreshes after a sync. A project deleted in Labels while open shows "This project no longer exists". Empty states follow section 9. | Met | `Projects.test.tsx` "refetches after a sync and keeps the rows while loading", "points to Sources & sync when there are no sessions at all", "offers to widen the range when no project has usage in it", "has no widen button when the range is already All history"; `ProjectDetail.test.tsx` "refetches after a sync and when the range changes", "shows "This project no longer exists" with a way back to the list", "shows an unused project as kept in Labels, with no figures", "offers to widen when the project has no usage in the period"; `detail.test.ts` "is not_found after a rename; the new name has the same figures", "is not_found after a delete (sessions moved to another project)"; `projects-list.spec.ts` (empty range and Widen). |

### Findings (not fixed)

- A rename or delete in Labels while a detail is open is covered in two halves (main answers `not_found`; the detail shows the not-found state). No single end-to-end test runs the whole round trip.
- The detail CSV has no project-level rates (section 8). They are on the page only.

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
