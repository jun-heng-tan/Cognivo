# Cognivo docs

Skills and source code do not reference these files. The docs may reference each other and the code.

## Which doc to trust

- **Implemented behaviour:** `features/*_Implementation.md`. Written from the code and tests, so it wins over a spec when they differ.
- **Intent and acceptance:** `features/*_Spec.md` and `product/`. A spec says what was wanted and carries that feature's acceptance table with test evidence.
- **Current system:** `architecture/Architecture.md`. `architecture/Technical_Architecture.md` is the original design intent.

## product/

| File | What it is |
|---|---|
| [Product_Specification_Overview.md](product/Product_Specification_Overview.md) | Product goals and scope |

## architecture/

| File | What it is |
|---|---|
| [Architecture.md](architecture/Architecture.md) | How the app is built today, including how to add an IPC channel |
| [Directory_Structure.md](architecture/Directory_Structure.md) | Where every folder is and what goes in it |
| [Technical_Architecture.md](architecture/Technical_Architecture.md) | Original design intent |
| [Database.md](architecture/Database.md) | How the local database works and how to change it |
| [Claude_Code_History_Fields.md](architecture/Claude_Code_History_Fields.md) | Verified field survey of Claude Code history files |

## features/

[Principles.md](features/Principles.md) holds the rules every feature follows.

| Feature | Spec (intent and acceptance) | Implementation (from the code) |
|---|---|---|
| Consent | [Consent_Spec.md](features/Consent_Spec.md) | [Consent_Implementation.md](features/Consent_Implementation.md) |
| Sources | [Sources_Spec.md](features/Sources_Spec.md) | [Sources_Implementation.md](features/Sources_Implementation.md) |
| Sync | [Sync_Spec.md](features/Sync_Spec.md) | [Sync_Implementation.md](features/Sync_Implementation.md) |
| Stored-data summary | [Stored_Data_Summary_Spec.md](features/Stored_Data_Summary_Spec.md) | [Stored_Data_Summary_Implementation.md](features/Stored_Data_Summary_Implementation.md) |
| Retention | [Retention_Spec.md](features/Retention_Spec.md) | [Retention_Implementation.md](features/Retention_Implementation.md) |
| Database deletion | [Database_Deletion_Spec.md](features/Database_Deletion_Spec.md) | [Database_Deletion_Implementation.md](features/Database_Deletion_Implementation.md) |
| Recovery screen | [Recovery_Spec.md](features/Recovery_Spec.md) | [Recovery_Implementation.md](features/Recovery_Implementation.md) |
| Diagnostics | [Diagnostics_Spec.md](features/Diagnostics_Spec.md) | [Diagnostics_Implementation.md](features/Diagnostics_Implementation.md) |
| Projects | [Projects_Spec.md](features/Projects_Spec.md) | Not built yet. Plan: [Projects_Plan.md](features/Projects_Plan.md) |

## Conventions

- File names are Title_Case. Folders are lowercase.
- Change a feature's behaviour, its spec and its implementation doc in the same change.
