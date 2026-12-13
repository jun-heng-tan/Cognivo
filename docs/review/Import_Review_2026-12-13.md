# Import Runner, Worker & Importer Review — 2026-12-13

Scope: the history import feature in `src/main/worker/` (`runner.ts`, `import-worker.ts`, `messages.ts`), `src/main/domains/importer/` (`import.ts`, `parser/`, `status.ts`, `skip-log.ts`) and `src/main/store/repositories/import-writer.ts`. It compares them with the reference project `References/omnilogue` and reviews code quality, scalability and maintainability. No project code was modified. Line numbers are as of this date.

This review builds on `Architecture_Review_2026-12-10.md`. Where a finding overlaps one there, it says so. Finding 15 there (worker job graph) and finding 17 (push events) are the main open items that this review's findings feed into.

## Summary

The import is in good shape where it matters most. It stores data **persistently and incrementally**: each file has a byte checkpoint, writes are batched with the checkpoint in the same transaction, upserts are idempotent, and the format knowledge sits in one pure parser. It is built to be **cancellable**, records **no content**, and is **well tested** (36 runner tests with a fake worker, 47 importer tests, a perf test). omnilogue has nothing that does this job. It re-parses files on demand and caches the results only in memory.

The weaknesses are about **structure and growth**, not correctness:
- Two very long functions hold most of the logic: `importHistory` (~480 lines of nested closures) and `createImportRunner` (two near-copies of one job lifecycle).
- Retention runs in two places.
- Memory grows with total history size.
- The post-import phase can't be seen or cancelled.
- Nothing starts a sync automatically after boot.

| # | Finding | Kind | Impact | Effort |
|---|---------|------|--------|--------|
| 1 | `importHistory` is one ~480-line function with nested closures | Maintainability | High | M |
| 2 | The runner duplicates the job lifecycle for sync and recalculate | Maintainability | High | M |
| 3 | The post-import phase (recompute, retention, labels) can't be seen or cancelled | UX / robustness | Medium | S–M |
| 4 | Run-wide `Set`s grow with total history size | Scalability | Medium | S |
| 5 | Retention is applied in two places | Maintainability | Medium | S |
| 6 | No automatic sync after boot, and requests made during a run are dropped | Product / scalability | Medium | M |
| 7 | Runner start results and reason codes are inconsistent | Correctness | Low–Med | S |
| 8 | Runner deps are mostly optional; domain logic lives in the runner | Maintainability | Low–Med | S |
| 9 | Import writer parameters are untyped | Maintainability | Low–Med | S |
| 10 | Fixed per-file overhead: one query per file per sync, at least 3 commits per changed file | Scalability | Low now | S |
| 11 | Turn lookups have no composite index | Scalability | Low–Med | S |
| 12 | Run counters drift when a batch rolls back | Correctness | Low | S |
| 13 | Files are identified by path only | Robustness | Low | S |
| 14 | Files are opened following symlinks (check-then-open gap) | Security hygiene | Low | S |
| 15 | A final line with no trailing newline is never imported | Correctness | Low | S |
| 16 | Progress: final event dropped, pushed every 200 ms but polled every 1 s | UX | Low | S |
| 17 | Test gaps | Testing | Medium | S–M |

---

## Part 1 — Comparison with omnilogue

### What omnilogue actually has

omnilogue has **no import runner and no worker**. It has no database of imported history. Its equivalent is made of three parts:

1. **On-demand parallel scans.** Each stats command, such as `get_project_token_stats` in `src-tauri/src/commands/stats.rs:5008`, walks the files and parses them in parallel with `rayon` `par_iter`. Files are read through `mmap`.
2. **An in-memory per-file aggregate cache** (`commands/stats/cache.rs`). It holds one `FileAggregate` per file, split into per-UTC-day buckets. An entry is keyed by **file identity (device + inode)**, not by path. It is checked against `(size, mtime)` taken *before* parsing, and the cache is capped at `MAX_CACHE_ENTRIES = 16_384`. When a file changes, the whole file is parsed again.
3. **A debounced file watcher** (`commands/watcher.rs`). It uses `notify` with a 500 ms debounce, filters out events where the file's size and mtime did not change, and emits `session-file-changed` events. Each window refetches when it receives one. A "live refresh" setting turns the watcher off.

Supporting pieces: `stats/session_files.rs` walks without following symlinks and checks the file type at open time (a file swapped for a FIFO or symlink is refused). `providers/scan_report.rs` collects the parts of a store that could not be read, so callers can report coverage.

### Side by side

| Aspect | Cognivo | omnilogue |
|---|---|---|
| Model | Persistent, incremental load into SQLite | Re-parse on request, results cached in memory |
| History older than Claude Code's cleanup period | **Kept** (it is already in the DB) | Lost when Claude Code deletes the file |
| Cold start | Fast: reads only new bytes | Re-parses every file, since the cache is memory-only |
| Change detection | Path + `(size, mtime)` + `bytes_read`; **resumes mid-file** | Inode + `(size, mtime)`; re-parses the **whole file** |
| Trigger | Boot, manual "Sync now", source edit | Debounced FS watcher (live) |
| Concurrency | One worker thread, files one after another, one writer | `rayon` across files, mmap reads |
| Dedup of streamed duplicates | SQL `ON CONFLICT … MAX` merge, stored | In-memory dedup key per scan (`dedup_usage_key`) |
| Memory bounds | 1 MiB read chunks, but run-wide `Set`s are unbounded (finding 4) | Explicit caps (16,384 cache entries; 10k LRU in watcher) |
| Unreadable parts | `onSourceSkipped`/`onFileFailed` logs + `filesFailed` count | `ScanReport` returned to the caller |
| FS safety | `Dirent.isFile()` filter; later `stat`/`open` follow symlinks | Never follows symlinks; checks at open; FIFO-safe |
| Cancel / progress | `SharedArrayBuffer` flag, throttled progress | Not needed (each scan belongs to one request) |
| Format knowledge | One pure parser (`parser/index.ts`) | Two parse pipelines that must agree byte-for-byte (`global_stats_cache` vs `message_stats_cache`) |
| Code layout | Layered, small files, lint-enforced boundaries | `stats.rs` is 10,324 lines; global `OnceLock` statics |

### Where Cognivo is stronger (keep)

- **It persists data and resumes.** The checkpoint is committed with each batch (`import.ts:507-554`), so a cancel, crash or quit loses at most one batch. The data also outlives Claude Code's transcript cleanup, which omnilogue cannot match by design.
- **It is idempotent by construction.** MAX/COALESCE upserts (`import-writer.ts:95-135`) make re-reads harmless. When a price input changes, the stored cost is cleared, so the row is re-priced on the next recompute.
- **There is one format-aware module.** The parser does no I/O and touches no DB. omnilogue's two pipelines, which must give byte-identical results, show the cost of not having this.
- **The worker can be tested.** `WorkerLike`/`CreateWorker` injection (`runner.ts:16-28`) lets 36 runner tests run without threads.
- **It records no content.** Only counts, codes and path hashes are stored.

### What to borrow from omnilogue

- **A debounced watcher plus a signature filter** for automatic sync (finding 6).
- **File identity checks** to detect a swapped or rewritten file (finding 13).
- **Explicit memory caps**, stated in a comment next to the cap, for anything that grows with history size (finding 4).
- **Checks made at open time, not at walk time** (finding 14).
- **Parallel parsing, only if profiling shows the import is CPU-bound on `JSON.parse`.** SQLite has one writer, so the shape would be N parse workers feeding the single writer worker. This is not worth doing before finding 10's multi-file perf test shows where the time goes.

### What not to copy

- Very large files, and two parsers for the same format.
- Process-wide mutable singletons (`OnceLock<Mutex<…>>` caches). The 2026-12-10 review's finding 7 removed these from Cognivo.
- In-memory-only state. It forces a full re-parse at every launch and does not scale with history length.

---

## Part 2 — Findings

### 1. `importHistory` is one ~480-line function with nested closures
**Issue.** `import.ts:160-640` holds every concern of the import in one function:
- source discovery and stat
- per-file skip and resume decisions
- inline retention
- a chunked line reader (`import.ts:566-607`)
- a 140-line `handle` switch that maps each `ParsedRecord` to a writer call (`import.ts:365-502`)
- batch transactions, the finish transaction and the summary

`importFile` and `handle` are closures, so they share mutable state with the outer function: `summary`, `seenSessions`, `bytesDone`, `filesDone`.

**Why it matters.**
- **Each new record kind makes it longer.** A new record kind (for example hook events or MCP calls) means editing the middle of this function.
- **It is hard to test in pieces.** You can't test the line reader, the record mapping or the skip/resume rule without a DB and real files. The 47 importer tests all go through `importHistory`.
- **Shared mutable state makes changes risky.** Finding 12 is a direct result of it.

**Recommended solution.** Split by role inside `domains/importer/`, without changing behaviour:
```
domains/importer/
  index.ts            public API (unchanged)
  run.ts              importHistory: orchestrates discover → plan → importFile, owns the summary
  discover.ts         discover(), listDirs/listFiles, source-skip reporting
  plan.ts             pure: (SourceRow | undefined, stat, cutoff) → 'exclude' | 'skip' | { start, baseErrors, restart }
  read-lines.ts       generator: readLines(fd, start, size) → { text, offset, end }  (no DB)
  record-sink.ts      createRecordSink(writer, counters): handle(record) — the switch, one case per kind
  file-import.ts      importFile(): batches, transactions, checkpoint, finish
  parser/             unchanged
```
- `plan.ts` and `read-lines.ts` become pure, so they can be unit-tested without a DB.
- Pass the summary counters as an explicit object owned by `run.ts`, not as captured closure state.
- Use a `switch` with an exhaustive `never` check in `record-sink.ts`. Adding a `ParsedRecord` kind then fails to compile until it is handled.

### 2. The runner duplicates the job lifecycle for sync and recalculate
**Issue.** In `runner.ts`, `start()` (`186-338`) and `startRecalculate()` (`339-449`) repeat the same steps:
- the guard checks (`isResetting`, `consentOk`, `active`)
- the "no worker" path
- creating the cancel flag
- spawning the worker inside `try`
- setting `active`
- the `settled`/`finish` latch
- the `error` and `exit` handlers
- `active = null; resolve()`

Only the message mapping and the success side effects differ. The names also differ between layers for the same job: the status says `job: 'sync' | 'recalculate'`, but the worker says `'import' | 'reprice'`.

**Why it matters.**
- **A fix to one lifecycle can miss the other.** For example, the two already differ: the guards return different reason codes (finding 7).
- **A third job costs another ~110 lines.** Backfill, export or a rebuild of derived tables would each add a copy, which works against the 2026-12-10 review's finding 15.

**Recommended solution.**
- Write one generic `launchJob(spec)`. It owns the guards, the spawn, the latch, the `error`/`exit` handling and the `active` lock. A job spec gives:
  - `data`: the worker data
  - `onMessage(msg, set)`: maps progress messages to status
  - `onDone(msg)`: success side effects, such as stamping sources or `onRecalculated`
- Put the specs in `worker/jobs/sync.ts` and `worker/jobs/recalculate.ts`. `runner.ts` keeps the lock, `status`, `cancel`, `whenIdle` and `shutdown`.
- Use one name for each job everywhere (`'sync' | 'recalculate'`), and give each job its own message types (`{ job: 'sync', type: 'progress' }`).
- This pairs with the worker side of finding 15 in the earlier review, where each job is a list of pipeline steps.

### 3. The post-import phase can't be seen or cancelled
**Issue.** The worker posts `done` only after it has run `recompute`, then `retain`, then `labels` (`import-worker.ts:134-137`).
- **It looks stuck.** While those steps run, the status stays `running` and progress shows the last import value, usually close to 100%.
- **It can't be stopped.** None of the three steps checks the cancel flag. With `touchedSessionIds === null` (more than 5,000 sessions), `recomputeStale` does a full pass.
- **Quitting kills the thread.** On quit, `shutdown(3000)` cancels, waits 3 s, then terminates the thread in the middle of a transaction. SQLite rolls that transaction back safely, but the work is lost.

**Why it matters.**
- From the user's side, a large first import ends with the app looking frozen.
- Quit and reset (`retention/operations.ts:112`) wait on this phase, which they cannot interrupt.

**Recommended solution.**
- Add a `phase` field to the progress message: `'reading' | 'analysing' | 'retention' | 'labels'`. Post it when each step starts. The UI can then show "Analysing…" instead of a stalled bar.
- Pass `shouldCancel` into `recomputeStale` and check it between sessions, as `repriceAll` already does. Its work is found again by query, so stopping early is safe.
- Retention and labels are short. Checking the flag before each of them is enough.

### 4. Run-wide `Set`s grow with total history size
**Issue.** `seenSessions`, `seenMessages`, `seenTools` and `seenTurns` (`import.ts:220-223`) hold every key written during a run. Their only use is the "upserted" counts. On a first import, or after a reset, they hold every message ID and tool-use ID in the user's history.

**Why it matters.** Each entry is a short string, and V8 uses roughly 50–100 bytes per `Set` entry. 1M API messages plus 3M tool events comes to several hundred MB of worker heap, only for summary counts. The rest of the import is bounded: 1 MiB read chunks and 500-line batches.

**Recommended solution.**
- Count rows with the statement result instead. Use `run(...).changes`, or `INSERT … RETURNING` with a flag for whether the row was new, and split the counts into `inserted` and `updated`. This is O(1) memory, and it gives a more useful number: a re-run reports 0 new rows, not "N upserted".
- Keep `seenSessions` only as long as it is needed for `touchedSessionIds`, and stop adding to it after `TOUCHED_SESSIONS_CAP + 1` entries. The result is `null` past the cap anyway.
- Add a comment next to the cap that states the memory bound, as omnilogue does.

### 5. Retention is applied in two places
**Issue.** Three retention behaviours run during one sync:
- **Files skipped by mtime.** `import.ts:241-248` (`filesExcluded`) does not read files older than the cutoff. This is a read optimisation, which is fine.
- **Inline delete of touched-but-old sessions.** `import.ts:273-281` deletes a session right after its file was imported, if it is older than the cutoff. It calls `deleteSessions` directly.
- **`applyRetention`.** The worker then runs `applyRetention` (`import-worker.ts:55-67`) using the same rule (`COALESCE(ended_at, started_at) < cutoff`, `store/repositories/sessions.ts:83`).

The inline delete is redundant: every session it deletes, the later `applyRetention` would delete too. The cutoff is also computed twice, at slightly different times (`t0` in the importer, then again in the worker).

**Why it matters.**
- A future change to the retention rule must be made in two places.
- The importer still depends on the deletion repository. The 2026-12-10 review's finding 4 kept this edge "so counts and ordering are unchanged".
- Subagent files run after main files, so they can re-create a session that was just deleted. It is then deleted again.

**Recommended solution.**
- Remove the inline delete. Keep the mtime skip.
- Compute the cutoff once, in the worker (or the pipeline step). Pass the same value to the importer's mtime skip and to `applyRetention`.
- Accept a small change in the run summary: `sessionsUpserted` will include sessions that retention then removes. The `retention.applied` log already reports those deletions.
- Update the one or two importer tests that assert the inline behaviour.

### 6. No automatic sync after boot, and requests made during a run are dropped
**Issue.** A sync starts in three cases: at boot (`app/index.ts:294`), from "Sync now", or after a source edit (`sources/operations.ts:108`). While the app stays open, nothing picks up new Claude Code activity. A `start()` call during a run returns `already_running` and is dropped. So a source edit made during a sync is not imported until the user syncs again.

**Why it matters.**
- People keep this app open next to Claude Code. The dashboard falls behind without telling them.
- Adding a timer or a watcher later needs coalescing, and the runner can't coalesce requests today.

**Recommended solution.**
- **Coalescing first.** Add `requestSync()` to the runner. If a sync is running, it sets a `pending` flag, and the runner starts one more sync when the current one exits. Repeated requests cost at most one extra run. Keep `start()`'s explicit result for the UI button.
- **Then a watcher, behind a setting** (as omnilogue's `liveRefresh` does). Watch the resolved sources recursively from main, debounce for 2–5 s (longer than omnilogue's 500 ms, because a sync costs more than a refetch), and call `requestSync()`.
  - Node's `fs.watch` supports `recursive` on macOS and Windows, and on Linux since Node 20. Use a periodic timer as the fallback where it fails.
  - Ignore events whose `(size, mtime)` matches the stored `source_files` row.
- The incremental checkpoint makes frequent syncs cheap: a quiet sync is one walk plus a `stat` per file (see finding 10).
- Push a `data-changed` event when a sync finishes (findings 9 and 17 of the earlier review), so open screens refresh.

### 7. Runner start results and reason codes are inconsistent
**Issue.**
- When no worker is available or the spawn throws, `start()` returns `{ started: true }`, even though the run failed (`runner.ts:207-211`, `232-241`). `startRecalculate` does the same with `{ ok: true }`. Callers such as `sources/operations.ts:108` report `started: true`.
- During a reset, `start()` returns `reason: 'already_running'` (`runner.ts:187`), but `startRecalculate` returns `'resetting'`.
- When there are no sources, `set({ ...IDLE })` clears the previous run's summary and error (`runner.ts:197`). The user loses "last sync failed" information just by removing their sources.

**Why it matters.**
- A failure that was reported as a success can only be seen by polling status.
- Reason codes that mean different things in different places are hard to handle correctly in the UI.

**Recommended solution.**
- Return `{ started: false, reason: 'spawn_failed' }` (and the `ok: false` form for recalculate), and still set the error status.
- Add `'resetting'` to `ImportStartResult`.
- Leave `current` as it is on `no_sources`. Finding 2's shared guard fixes all of these in one place.

### 8. Runner deps are mostly optional; domain logic lives in the runner
**Issue.**
- In `ImportRunnerDeps` (`runner.ts:30-65`), most settings methods are `Partial<Pick<…>>`, and so are `getPricing`, `getRetentionDays`, `isResetting` and `log`. Each use needs `?.`, which silently does nothing in production if wiring is missed.
- `onStatus` is not passed by `app/index.ts`, so in production it is dead code.
- `stampSources` (`runner.ts:137-156`) applies the per-source `lastSyncedAt` rule and the "changed since sync" rule. That is sources-domain logic inside the worker layer.

**Why it matters.**
- Optional deps exist for test convenience, and they hide wiring mistakes.
- Source rules are split between `domains/sources` and `worker/runner`.

**Recommended solution.**
- Make the deps required. Add a `fakeRunnerDeps()` helper in `tests/helpers/` that fills them in.
- Move `stampSources` to `domains/sources/` (for example `markSourcesSynced(settings, runSources, snapshot, iso)`). The runner calls it from the sync job's `onDone` (finding 2).
- Drop `onStatus` until finding 17 needs it, then use it to push status to the renderer.

### 9. Import writer parameters are untyped
**Issue.** Every writer method takes `Params = Record<string, unknown>` (`import-writer.ts:4`). `import.ts` maps each `ParsedRecord` to the named parameters by hand, for example the 23 fields of `upsertMessage` at `import.ts:384-408`.

**Why it matters.**
- A misspelled or missing key is caught only at runtime: better-sqlite3 throws "Missing named parameter".
- A renamed record field type-checks and then fails at run time.
- The mapping between the parser's types and the schema exists only in this hand-written code.

**Recommended solution.**
- Give each writer method a typed input. The simplest version takes the parser types directly, for example `upsertMessage(r: ApiUsageRecord, version: string | null)`, and the writer does the camelCase → parameter mapping next to its SQL.
- The parser is already the format boundary and `store/` is the schema boundary, so this moves the mapping to the layer that knows the column names. It also shrinks finding 1's `record-sink.ts`.

### 10. Fixed per-file overhead: one query per file per sync, at least 3 commits per changed file
**Issue.**
- **Every sync,** for every file: one `statSync` and one `getSource` query (`import.ts:207-238`).
- **Every changed file:**
  - an auto-committed `insertSource` (`import.ts:322`)
  - one transaction per 500-line batch
  - a separate `finish` transaction (`import.ts:613-628`)
  - one `ensureSession` call the first time each session appears in a batch, which runs inside the batch transaction
- **The perf test** (`tests/perf/importer-perf.perf.ts`) measures one 50 MB file, so it does not cover this overhead.

**Why it matters.**
- Heavy users have tens of thousands of small subagent files. Discovery cost and per-file commits matter more for them than MB/s on one large file.
- With WAL and `synchronous = NORMAL`, commits don't fsync, but each still takes the write lock. That contends with main-process writes (the 2026-12-10 review's finding 16).

**Recommended solution.**
- Load `source_files` into a `Map<path, SourceRow>` once per run, with one query.
- Move `insertSource` into the first batch transaction.
- For files smaller than one batch, commit the batch and the finish in the same transaction.
- Add a second perf scenario: 20,000 files of 5–50 KB each, a cold run and a no-change run, with time budgets. Use it to decide whether parallel parsing (Part 1) is worth doing.

### 11. Turn lookups have no composite index
**Issue.** `turnDuration` and `insertCompaction` (`import-writer.ts:165-180`) both run this lookup for each record:

```sql
SELECT turn_id FROM turns WHERE session_id = ? AND prompted_at <= ? ORDER BY prompted_at DESC, rowid DESC LIMIT 1
```

The only indexes are on `turns(session_id)` and `turns(prompted_at)`, each on its own (`0000_init.sql:228-229`).

**Why it matters.** SQLite uses one index, then sorts the matching rows. Each `turn_duration` record in a long session (thousands of turns) costs O(turns in the session). The cost grows with session length, and long agentic sessions are getting longer.

**Recommended solution.** Add a migration: `CREATE INDEX turns_session_prompted_idx ON turns(session_id, prompted_at)`. It makes the existing `turns_session_id_idx` redundant. Check the change with `EXPLAIN QUERY PLAN` in a repository test.

### 12. Run counters drift when a batch rolls back
**Issue.** `processBatch` (`import.ts:507-554`) changes `lineNo`, `summary.errorLineCount`, `recordsParsed`, `linesSkipped`, `drift` and the `seen*` sets *inside* the transaction callback. If a write throws, the transaction rolls back but those changes stay, and the file is then counted in `filesFailed`. The next run reads the same lines again and counts them again.

**Why it matters.** Only the run summary and the logs are affected, not stored data. But the counts are no longer trustworthy for exactly the runs where something went wrong, and those are the runs where people read them.

**Recommended solution.** Collect the batch's counts in a local object. Merge it into `summary` only after `processBatch` returns. Finding 1's explicit counters object makes this natural.

**Status: done (2026-12-13).** No behaviour change on success. `importFile` now collects each batch in a `BatchCounts` object and `mergeBatch()` folds it into `summary` and the `seen*` sets after `processBatch` returns. File-local state (`lineNo`, `drift`, `errorCount`, `version`) is left as it was, because a throw abandons the file. New test in `importer.test.ts`: a failing third batch leaves the counts and checkpoint at the committed batches, and the retry counts the rest once.

### 13. Files are identified by path only
**Issue.** A file is resumed from `bytes_read` when its size is at least the stored `bytes_read` (`import.ts:263`). A file replaced at the same path by another file of equal or larger size would resume at an offset in the middle of unrelated content. This can happen after a restore, a sync tool, or a Claude Code rewrite. omnilogue keys its cache by device and inode for this reason (`cache.rs`, issue #712 there).

**Why it matters.** It is rare, but when it happens it is silent. The first partial line is counted as a parse error, and earlier lines in the new file are never imported.

**Recommended solution.** Store a small fingerprint in `source_files`: `ino` plus a hash of the first 4 KiB. If it no longer matches, restart from 0. Upserts are idempotent, so a restart is always safe.

### 14. Files are opened following symlinks (check-then-open gap)
**Issue.** Discovery filters with `Dirent.isFile()`, which excludes symlinks and FIFOs. But `statSync` and `openSync` (`import.ts:209`, `569`) run later and follow links. A file swapped for a symlink or a FIFO between the walk and the open would be followed. A FIFO would block `readSync`, and with it the worker and its cancel checks.

**Why it matters.** It is low risk on a single-user machine, but the worker would hang with no way to cancel it except `terminate()`. omnilogue makes the decision at the open itself (`session_files.rs`, #698).

**Recommended solution.** Open with `fs.constants.O_RDONLY | O_NOFOLLOW | O_NONBLOCK` where the platform supports it. Then call `fstatSync(fd)` and refuse anything that is not a regular file. Use that `fstat` for size and mtime, so the check and the read are about the same file.

### 15. A final line with no trailing newline is never imported
**Issue.** Only lines that end in a newline are consumed (`import.ts:566-603`). `finishSource` still records `size_bytes = st.size`, so the next run sees no change and skips the file (`import.ts:249-262`). The last line is imported only if the file grows again.

**Why it matters.** Claude Code normally ends each line with a newline, so this happens only to files that were cut off or written by other tools. The data is lost quietly, though.

**Recommended solution.** When `consumed < st.size` after the read, store `size_bytes = consumed`. The next sync then looks at the tail again, which costs a few bytes. Alternatively, if the tail parses as a whole JSON record and the file is older than a few minutes, consume it.

### 16. Progress: final event dropped, pushed every 200 ms but polled every 1 s
**Issue.**
- The import progress throttle (`import-worker.ts:120-125`) can drop the last event. The reprice throttle always sends `done === total` (`import-worker.ts:88`).
- The worker posts every 200 ms, and the runner logs each event at debug level. But the renderer polls `import:status` every 1 s (`useImportRun.ts:5`), so 4 of every 5 events are never seen.

**Why it matters.** The cost is small, but the progress UI ends early and the two sides have no shared rate.

**Recommended solution.**
- Always forward the event where `filesDone === filesTotal`.
- Once findings 17 and 9 of the earlier review land, push progress to the renderer and stop polling, throttled once in main. Until then, a 500 ms worker throttle is enough.

### 17. Test gaps
Today's tests are strong for the parser, the importer and runner state. Gaps:
- **Worker pipeline.** `integration/import-worker.test.ts` has 3 tests. Add tests for the order (import → recompute → retention → labels), the error path's repair pass (`recompute([])`), and, after finding 3, cancelling during recompute.
- **Rollback.** Make a batch write fail and check that the run counts and the checkpoint are unchanged (finding 12).
- **Resume after a failure.** A file that fails after some batches committed should resume from `bytes_read` on the next run.
- **Edge cases.** A tail with no newline (finding 15), and a file replaced at the same path (finding 13).
- **Perf.** Many small files, both cold and with no changes (finding 10). Peak heap on a large synthetic history (finding 4).
- **Index.** An `EXPLAIN QUERY PLAN` check for the turn lookup (finding 11).

---

## Suggested sequencing

1. **Quick fixes (S, no structure change):** findings 7, 11, 12, 15 and 16. Each is small and has its own test.
2. **Importer split (finding 1), with findings 9 and 4.** Do typed writer inputs and counting by `changes` while the code is being split, because they touch the same lines. Then remove the inline retention (finding 5).
3. **Runner (findings 2 and 8).** One job lifecycle and required deps. This is the runner half of the 2026-12-10 review's finding 15.
4. **Worker pipeline (finding 3, and finding 15 of the earlier review).** Steps with phases and cancellation. The cutoff is computed once here.
5. **Freshness (finding 6, and findings 17 and 9 of the earlier review).** Coalesced `requestSync`, then an optional watcher, then push events.
6. **Hardening and scale (findings 10, 13 and 14),** guided by the new multi-file perf test.
