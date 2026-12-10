# Claude Usage Intelligence: Product Overview

**Working name:** COGNIVO

**Scope of this document:** features and behaviour only, not layouts, screens, or visual design.

---

## 1. What It Is

An application that runs on the user's own computer (macOS, Windows, and Linux). It gives analytics on the cost, limits, and effectiveness of **AI providers and models**.

### The five promises

| Promise     | What the user gets                                                                                                                                                              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **See**     | Where their usage and money went, by day, project, and session, and how close they are to plan limits.                                                                          |
| **Judge**   | Whether spending was _worth it_: objective indicators of how each session, or group of sessions (e.g. a task or project), went, plus the user's own ratings.                   |
| **Improve** | Evidence from their own history on which prompt habits, skills, and agents go with better or worse sessions, with suggestions to improve prompts, skills, and agents.            |
| **Build**   | Workflows, skills, or agents worth extracting for global or per-project use.                                                                                                   |
| **Share**   | Spending and effectiveness data that can be shared (manual in version 1).                                                                                                       |

---

## 2. Who It Is For

Software developers and project managers who want to keep track of how AI is being used.

---

## 3. Key Concepts

- **Session / turn:** one continuous Claude Code conversation / one Claude response within it.
- **Outcome signals:** observable signs of how a session went, such as tool errors, interruptions, rework (same file edited repeatedly), compaction, possible corrections, and rejections. _(List not final.)_
- **Project:** a group of sessions. By default one per folder; user-editable.
- **Task identifier:** a label that groups sessions under one task (e.g. a Jira task ID).
- **Task type:** the kind of work done (e.g. development).

---

## 4. Features

| #   | Feature                    | What it does                                                                                                                   |
| --- | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| 1   | **Cost & Token Tracking**  | Reads session files (`.jsonl`) to extract token usage per session and estimate cost from the provider's current price list.    |
| 2   | **Overview Dashboard**     | Shows spending, token usage, error rate, session health, and rated sessions. Filterable by period, model, and project. _(Final metrics and filters to be confirmed.)_ |
| 3   | **Sources**                | Lets the user add multiple locations to read session files from.                                                               |
| 4   | **Pricing Management**     | Lets the user set custom pricing per model, used to estimate cost.                                                             |
| 5   | **Consent Management**     | Explains what is read and how privacy is handled. The user can revoke or re-grant consent at any time.                         |
| 6   | **Application Summary**    | Shows facts about the app's own data, such as database size and number of sessions read.                                       |
| 7   | **Retention Management**   | Lets the user choose how long data is kept (e.g. 30 days, 90 days, forever).                                                   |
| 8   | **Database Deletion**      | Lets the user delete all data the app has stored.                                                                              |
| 9   | **Sessions**               | Lists sessions with filters and bulk labelling (project, task type, task, tags, rating), and opens each session's turns, summary, and health signals. Spec: [Sessions_Spec.md](../features/Sessions_Spec.md). |

_More features to be added._


---

## 5. Product-Wide Behaviours

- **Certainty labels** on every figure (measured, derived, inferred, official, activity only). Cost figures are derived, since they are estimated from token usage and pricing.
- **No data ≠ zero:** gaps and unavailable values are shown as such, with the reason.
- **Withhold when thin:** patterns, comparisons, and forecasts that lack data are held back, with a note on what's needed.
- **Changes outside the product** (e.g. Claude Code settings) always show the exact change, require confirmation, keep a backup, and can be undone.
- **Privacy:** conversation text isn't stored by default; no internet use by default; credentials are never collected.
