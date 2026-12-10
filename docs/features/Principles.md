# Principles

Rules that every feature spec in this folder follows. Audience: UI/UX designers and developers. The specs describe **what each feature does and how it behaves**, not visual design, layout or code structure.

- **Local only.** Everything Cognivo reads and stores stays on the user's device. Nothing is sent to any cloud service. This statement appears wherever data use is described.
- **No consent, no data use.** Without consent the app does not read history, does not sync, and does not show stored data.
- **Revoking never deletes.** Consent and data are separate. Only Delete database and Retention remove data.
- **Claude's own files are never modified or deleted** by any Settings action.
- **Destructive actions are explicit.** Each one says what it does, what it keeps, and whether the app will relaunch. Every destructive confirmation names what is deleted and what is kept.
- **Settings never shows or logs message content.**

## Feature specs

| Spec | Feature |
|---|---|
| [Consent_Spec.md](Consent_Spec.md) | Consent state, gating, pop-up, management |
| [Sources_Spec.md](Sources_Spec.md) | Claude history locations |
| [Sync_Spec.md](Sync_Spec.md) | When and how history is imported |
| [Derived_Cost_Spec.md](Derived_Cost_Spec.md) | How cost is calculated from token usage |
| [Pricing_Spec.md](Pricing_Spec.md) | Price list, custom prices, recalculating costs |
| [Stored_Data_Summary_Spec.md](Stored_Data_Summary_Spec.md) | Read-only figures about stored data |
| [Retention_Spec.md](Retention_Spec.md) | Session-level retention |
| [Database_Deletion_Spec.md](Database_Deletion_Spec.md) | Delete database |
| [Recovery_Spec.md](Recovery_Spec.md) | Recovery screen when the database cannot be opened |
| [Diagnostics_Spec.md](Diagnostics_Spec.md) | Log location and version information |
