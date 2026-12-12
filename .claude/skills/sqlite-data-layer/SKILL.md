---
name: sqlite-data-layer
description: Architecture and best practice for the local SQLite storage in the Claude Usage Intelligence app (Electron main process, better-sqlite3). Covers ownership and access boundaries, connection setup, versioned migrations, data-kind separation, provenance and NULL semantics, resumable and idempotent import, worker-thread access, query safety, and export, delete, and retention. Use when designing or changing persistence, writing migrations, implementing import writes, or reviewing database code. The schema itself is not defined here; it changes as the product takes shape.
---

# SQLite data layer

This skill sets the rules for the data layer. It does not define tables. The schema is still changing, so take table design from the current code and the spec, and check it against these rules.

Project context: `.chiron-context.md`.

## Architectural rules

- **One owner.** Only the main process opens the database. The renderer gets data through typed IPC and never computes money or health values itself.
- **All SQL lives in `src/main/store/`.** One repository per table group in `store/repositories/`, with intent-named functions that take `db` first. Domains are logic only and never pass raw table or column names. Open transactions through `store/transaction.ts` (`inTransaction`, `transactional`); the domain owns the boundary. Lint enforces this (`sqlOutsideStore`).
- **Read-only on source data.** The importer reads Claude Code's history files and never writes to them.
- **Store metrics, not content.** Conversation text, thinking blocks, tool output, and raw request payloads stay out of the database by default (spec §7). Keep only the counts, timestamps, and labels the product needs.
- **Derived data is rebuildable.** Anything computed from imported data can be recomputed from it. That makes schema changes cheaper, and it means a bug in analysis is fixed by recomputing, not by migrating.
- **Keep three kinds of data apart:**
  1. _Imported_: copied from Claude Code files. Re-import may replace it.
  2. _Derived_: computed by the analysis engine. Recomputed freely.
  3. _User-owned_: ratings, tags, names, settings. Import and recomputation must never touch it.
- **Every derived value is labelled.** A value carries its certainty (measured, derived, inferred, estimate, official, activity only), the rule that produced it, and a reason where it is missing or withheld.
- **NULL means "not available", never zero.** A real zero is stored as zero. An unknown value is NULL, with a reason, so the UI can say why it is missing.

## Library

`better-sqlite3` is synchronous, which is fine in a worker thread and risky in the main event loop. Keep single queries short. Anything that scans a large history runs in a worker.

## Connection setup

Apply these settings on every connection, not only the first one:

```typescript
db.pragma('journal_mode = WAL') // readers do not block the single writer
db.pragma('foreign_keys = ON') // off by default in SQLite; cascades silently fail without it
db.pragma('synchronous = NORMAL') // safe under WAL, faster than FULL
db.pragma('busy_timeout = 5000') // wait for a lock rather than failing at once
```

- The database file lives in `app.getPath('userData')`. Never accept a path from the renderer.
- Tests use `:memory:` or a temporary file, never the user's database.

## Migrations

- Migrations are an ordered list in code. Each one runs in a transaction, and the version is stored in `PRAGMA user_version`.
- Migrations only move forward. A failed one rolls back and leaves the database at the previous version.
- Pre-release rule: until an official release there is ONE migration file, generated from `src/main/store/schema.ts` by drizzle-kit (`npm run db:generate` wipes and regenerates it). After release, stop regenerating and stack new migrations.
- Never edit a migration that has shipped. Add a new one.
- Keep migrations small and one concern each. Do not mix a data backfill and a schema change in one step.
- When a change would be expensive to migrate, prefer dropping and recomputing derived data over writing a complex migration for it.

## Modelling conventions

- **Money:** integer minor units (micro-dollars). Never floating point. Convert to a display string only at the edge.
- **Time:** ISO-8601 UTC as TEXT. It sorts correctly as text. Convert to local time only for display.
- **Enumerations:** a `CHECK` constraint on the allowed values, so bad data fails at the database.
- **Booleans:** `INTEGER` with `CHECK (x IN (0, 1))`.
- **Natural keys from the source:** use the source system's identifiers where they exist. They make re-import idempotent.
- **Indexes:** on the columns that filter and group the common views. Check them against real query plans (`EXPLAIN QUERY PLAN`), not guesses.
- **Cascades:** decide per relationship whether deleting a parent removes its children. Make it explicit in the migration.

## Import

Import is the riskiest path, so it has to survive interruption, repetition, and bad input.

1. **Skip unchanged sources.** Compare size and modification time against the last recorded state for each file. Skip files that have not changed.
2. **Checkpoint.** Record how far each file has been read, so the next run resumes instead of starting over.
3. **Read complete lines only.** A last line that is still being written stays unread until it is complete.
4. **Batch.** Write in batches inside one transaction. Advance the checkpoint in the same transaction, so a crash rolls back both together and nothing is half-imported.
5. **Be idempotent.** Use upserts keyed on the source identifier. Running the same import twice must leave the database unchanged.
6. **Isolate bad input.** A corrupt record is logged with its file and line, then skipped. It must not stop the file or the import.
7. **Recompute after each batch.** Refresh the derived data for the sessions just written.

```typescript
// <table> and <key> stand in for whatever the current schema defines.
const insertRecord = db.prepare(`
  INSERT INTO <table> (<key>, ...columns)
  VALUES (@key, ...@values)
  ON CONFLICT(<key>) DO NOTHING
`)

export const writeBatch = db.transaction((rows: ImportedRow[]) => {
  for (const row of rows) insertRecord.run(row)
})
```

The placeholders show the pattern only. The schema is not defined in this skill.

Prepare each statement once and reuse it. Use named parameters (`@name`), so a wrong name fails loudly rather than binding the wrong value.

## Threads and connections

- **Writer:** one worker thread owns import and recomputation, with its own connection.
- **Reader:** the main process has a separate read connection for IPC queries. WAL lets reads continue during writes.
- **Never share a connection object across threads.** Each thread opens its own.
- **Progress goes to the renderer as events** from the main process. Do not make the renderer poll the database.

## Queries

- **Bind parameters, never build SQL from strings.** This applies to values from the renderer too.
- **Validate IPC arguments in the main process** (dates, identifiers, enum values, ranges) before they reach a query.
- **Prefer precomputed results** for views that summarise across sessions. A query that scans everything on every screen load will not meet the performance budget.
- **Return the label with the value.** Query results should carry certainty and reason with the number, so the renderer cannot display one without the other.

## Export, delete, and retention

- **Export:** use `db.backup(destination)` for a consistent snapshot. It is safe while the app is running.
- **Delete all (F12):** close every connection first, then delete the database file together with its WAL and shared-memory companion files. Create a fresh database on the next launch. Do not delete rows one by one.
- **Retention:** remove raw imported rows only after the derived data that depends on them has been recomputed. Show the user what will change before removing anything.
- **Checkpoint after large writes:** run a WAL checkpoint after big imports, so the WAL file does not stay large.

## Native module

`better-sqlite3` is a compiled module, so Electron needs it built against its own Node version. Rebuild it as part of the install step, and treat a version-mismatch error as a build setup problem, not a code bug.

## Review checklist

- Is only the main process touching the database?
- Are foreign keys on for every connection?
- Does every migration run in a transaction and never edit a shipped one?
- Is money an integer, and time UTC text?
- Can a re-import run twice with no change?
- Is user-owned data untouched by import and recomputation?
- Does every derived value have a label, a rule, and a reason where needed?
- Are all SQL values bound as parameters?
