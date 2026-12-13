// Reads Claude Code history files (read-only) and upserts metrics into the store. No content is stored.
// Rules: .claude/skills/sqlite-data-layer/SKILL.md (Import). Format knowledge lives only in ./parser.
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import {
  MAX_AGENT_META_BYTES,
  agentMetaPath,
  isDriftReason,
  isTestedVersion,
  parseAgentMeta,
  parseLine
} from './parser'
import { cutoffFor } from '@main/common/retention-cutoff'
import { deleteSessions } from '@main/store/repositories/session-delete'
import { transactional } from '@main/store/transaction'
import { createImportWriter } from '@main/store/repositories/import-writer'
import type { AgentMeta, CostStateRecord, FileKind, ParseContext, ParsedRecord } from './parser'

export interface ImportProgress {
  filesDone: number
  filesTotal: number
  bytesDone: number
  bytesTotal: number
}
export interface ImportOptions {
  /** Already-resolved READ folders (a snapshot at sync start), e.g. ~/.claude/projects. */
  sources: string[]
  /** Retention period in days, snapshot at start; null = Forever (no cutoff). */
  retentionDays: number | null
  /** Called when a source folder is missing or unreadable. It is skipped; never an error for the run. */
  onSourceSkipped?: (info: { index: number; code: string }) => void
  onProgress?: (p: ImportProgress) => void
  /** Lines per transaction. Default 500. */
  batchSize?: number
  /** Polled between batches and files. When true, the current batch is committed with its checkpoint and the run stops. */
  shouldCancel?: () => boolean
  /** Called when a file fails. Index is 0-based; code is a system error code if any. Never the file name. */
  onFileFailed?: (info: { index: number; code?: string; message: string }) => void
}
export interface ImportErrorEntry {
  file: string
  /** 1-based line within the part of the file read in this run (absolute when the file was read from 0). */
  line: number
  /** Absolute byte offset of the line start. */
  offset: number
  reason: string
}
export interface ImportSummary {
  filesSeen: number
  filesImported: number
  filesSkipped: number
  filesFailed: number
  /** Files not read because their mtime is before the retention cutoff (no source_files row). */
  filesExcluded: number
  /** Files imported in this run with a Claude Code version other than the tested 2.1.x. A count only. */
  filesUntestedVersion: number
  recordsParsed: number
  linesSkipped: Record<string, number>
  errorLineCount: number
  /** Capped at 100 entries. */
  errors: ImportErrorEntry[]
  sessionsUpserted: number
  /** Sessions written in this run; null when there are more than TOUCHED_SESSIONS_CAP (treat as "all"). */
  touchedSessionIds: string[] | null
  apiMessagesUpserted: number
  toolEventsUpserted: number
  turnsUpserted: number
  /** turn_duration records with no earlier turn in the same session to attach to. */
  turnDurationsUnlinked: number
  durationMs: number
  /** True when the run stopped early on request; a later run resumes from the checkpoints. */
  cancelled: boolean
}

const ERROR_CAP = 100

export const TOUCHED_SESSIONS_CAP = 5000

export function defaultHistoryRoot(home: string = homedir()): string {
  return join(home, '.claude', 'projects')
}

interface SourceFile {
  path: string
  kind: FileKind
  sessionId: string
  agentId?: string
}

function listDirs(p: string): string[] {
  try {
    return readdirSync(p, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
  } catch {
    return []
  }
}
function listFiles(p: string, ext: string): string[] {
  try {
    return readdirSync(p, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith(ext))
      .map((e) => e.name)
      .sort()
  } catch {
    return []
  }
}

/** Session files first, then subagent files, so a session row is owned by its own file where it exists. */
function discover(root: string): SourceFile[] {
  const main: SourceFile[] = []
  const subs: SourceFile[] = []
  for (const project of listDirs(root)) {
    const pdir = join(root, project)
    for (const f of listFiles(pdir, '.jsonl')) {
      main.push({ path: join(pdir, f), kind: 'session', sessionId: f.slice(0, -'.jsonl'.length) })
    }
    for (const sid of listDirs(pdir)) {
      const sdir = join(pdir, sid, 'subagents')
      for (const f of listFiles(sdir, '.jsonl')) {
        if (!f.startsWith('agent-')) continue
        subs.push({
          path: join(sdir, f),
          kind: 'subagent',
          sessionId: sid,
          agentId: f.slice('agent-'.length, -'.jsonl'.length)
        })
      }
    }
  }
  return [...main, ...subs]
}

/** The meta file beside a subagent's history file. */
function readAgentMeta(historyPath: string): AgentMeta | null {
  try {
    const path = agentMetaPath(historyPath)
    const st = statSync(path)
    if (!st.isFile() || st.size > MAX_AGENT_META_BYTES) return null
    return parseAgentMeta(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}

interface SessionAgg {
  cwd: string | null
  gitBranch: string | null
  entrypoint: string | null
  version: string | null
  title: string | null
  first: string | null
  last: string | null
}

/** One batch's counts. Merged into the run summary only after the batch's transaction commits. */
interface BatchCounts {
  recordsParsed: number
  errorLineCount: number
  errors: ImportErrorEntry[]
  linesSkipped: Record<string, number>
  turnDurationsUnlinked: number
  sessions: Set<string>
  messages: Set<string>
  tools: Set<string>
  turns: Set<string>
}

function newBatchCounts(): BatchCounts {
  return {
    recordsParsed: 0,
    errorLineCount: 0,
    errors: [],
    linesSkipped: {},
    turnDurationsUnlinked: 0,
    sessions: new Set(),
    messages: new Set(),
    tools: new Set(),
    turns: new Set()
  }
}

export function importHistory(db: Database.Database, opts: ImportOptions): ImportSummary {
  const t0 = Date.now()
  const batchSize = opts.batchSize ?? 500
  const cutoff = cutoffFor(opts.retentionDays ?? null, t0)
  const summary: ImportSummary = {
    filesSeen: 0,
    filesImported: 0,
    filesSkipped: 0,
    filesFailed: 0,
    filesExcluded: 0,
    filesUntestedVersion: 0,
    recordsParsed: 0,
    linesSkipped: {},
    errorLineCount: 0,
    errors: [],
    sessionsUpserted: 0,
    touchedSessionIds: [],
    apiMessagesUpserted: 0,
    toolEventsUpserted: 0,
    turnsUpserted: 0,
    turnDurationsUnlinked: 0,
    durationMs: 0,
    cancelled: false
  }

  const files: SourceFile[] = []
  const seenPaths = new Set<string>()
  opts.sources.forEach((root, index) => {
    try {
      readdirSync(root)
    } catch (err) {
      const c = (err as NodeJS.ErrnoException).code
      opts.onSourceSkipped?.({
        index,
        code: typeof c === 'string' ? c.toLowerCase() : 'unreadable'
      })
      return
    }
    for (const f of discover(root)) {
      if (seenPaths.has(f.path)) continue
      seenPaths.add(f.path)
      files.push(f)
    }
  })
  summary.filesSeen = files.length
  const sizes = new Map<string, { size: number; mtime: number } | null>()
  let bytesTotal = 0
  for (const f of files) {
    try {
      const st = statSync(f.path)
      sizes.set(f.path, { size: st.size, mtime: Math.floor(st.mtimeMs) })
      bytesTotal += st.size
    } catch {
      sizes.set(f.path, null)
    }
  }

  const writer = createImportWriter(db)

  // Keys seen in this run, for the "upserted" counts (rerunning the same data counts the same rows).
  const seenSessions = new Set<string>()
  const seenMessages = new Set<string>()
  const seenTools = new Set<string>()
  const seenTurns = new Set<string>()

  let bytesDone = 0
  let filesDone = 0
  const progress = (): void =>
    opts.onProgress?.({ filesDone, filesTotal: files.length, bytesDone, bytesTotal })

  const cancelRequested = (): boolean => opts.shouldCancel?.() === true

  for (const f of files) {
    if (cancelRequested()) {
      summary.cancelled = true
      break
    }
    const st = sizes.get(f.path)
    const row = writer.getSource(f.path)
    try {
      if (!st) throw new Error('cannot stat file')
      if (cutoff && st.mtime < cutoff.ms) {
        // Old file: not read, no source_files row (so a longer period re-imports it if still on disk).
        summary.filesExcluded++
        bytesDone += st.size
        filesDone++
        progress()
        continue
      }
      if (
        row &&
        row.status !== 'error' &&
        row.size_bytes === st.size &&
        row.mtime_ms === st.mtime
      ) {
        // The meta file can arrive after its history file was read.
        if (f.agentId !== undefined && !writer.runLinked(f.agentId)) importRun(f, f.agentId)
        summary.filesSkipped++
        bytesDone += st.size
        filesDone++
        progress()
        continue
      }
      const restart = !row || st.size < row.size_bytes || st.size < row.bytes_read
      const start = restart ? 0 : row.bytes_read
      const baseErrors = restart || !row ? 0 : row.error_count
      bytesDone += start
      const completed = importFile(f, st, start, baseErrors, row?.status === 'partial' && !restart)
      if (!completed) {
        summary.cancelled = true
        break
      }
      summary.filesImported++
      if (cutoff) {
        // Touched but old: the file was recent but the session's last activity is before the cutoff.
        const sess = writer.sessionActivity(f.sessionId)
        const last = sess ? (sess.ended_at ?? sess.started_at) : null
        if (last !== null && last < cutoff.iso) {
          deleteSessions(db, [f.sessionId])
          if (seenSessions.delete(f.sessionId)) summary.sessionsUpserted--
        }
      }
    } catch (e) {
      summary.filesFailed++
      const ec = (e as { code?: unknown } | null)?.code
      const msg = e instanceof Error ? e.message : 'unknown error'
      opts.onFileFailed?.({
        index: filesDone,
        message: msg,
        code: typeof ec === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(ec) ? ec : undefined
      })
      writer.insertSource({
        path: f.path,
        kind: f.kind,
        sessionId: f.sessionId,
        now: new Date().toISOString()
      })
      writer.failSource({ path: f.path, msg, now: new Date().toISOString() })
    }
    filesDone++
    progress()
  }

  /** Stores the run; a missing or unreadable meta file leaves its type and link NULL. */
  function importRun(f: SourceFile, agentId: string): void {
    const meta = readAgentMeta(f.path)
    writer.upsertRun({
      agentId,
      sessionId: f.sessionId,
      agentType: meta?.agentType ?? null,
      toolUseId: meta?.toolUseId ?? null
    })
  }

  function importFile(
    f: SourceFile,
    st: { size: number; mtime: number },
    start: number,
    baseErrors: number,
    wasPartial: boolean
  ): boolean {
    const now = new Date().toISOString()
    writer.insertSource({ path: f.path, kind: f.kind, sessionId: f.sessionId, now })
    const ctx: ParseContext = { fileKind: f.kind, sessionId: f.sessionId, agentId: f.agentId }
    let errorCount = baseErrors
    let version: string | null = null
    // Format drift (unknown record types, parser crashes). Sticky when a partial file is resumed.
    let drift = wasPartial
    let untestedVersion = false
    let consumed = start
    let cancelled = false

    // Batch state, flushed in one transaction together with the checkpoint.
    let pending: { text: string; offset: number; end: number }[] = []
    let lineNo = 0
    const sessionAggs = new Map<string, SessionAgg>()
    const costs: CostStateRecord[] = []
    let batchCounts = newBatchCounts()

    const aggFor = (sid: string): SessionAgg => {
      let a = sessionAggs.get(sid)
      if (!a) {
        a = {
          cwd: null,
          gitBranch: null,
          entrypoint: null,
          version: null,
          title: null,
          first: null,
          last: null
        }
        sessionAggs.set(sid, a)
        if (!seenSessions.has(sid)) batchCounts.sessions.add(sid)
        writer.ensureSession({ sessionId: sid, path: f.path })
      }
      return a
    }
    const touch = (a: SessionAgg, ts: string | null): void => {
      if (!ts) return
      if (a.first === null || ts < a.first) a.first = ts
      if (a.last === null || ts > a.last) a.last = ts
    }

    const handle = (r: ParsedRecord): void => {
      switch (r.kind) {
        case 'session_meta': {
          const a = aggFor(r.sessionId)
          a.cwd = r.cwd ?? a.cwd
          a.gitBranch = r.gitBranch ?? a.gitBranch
          a.entrypoint = r.entrypoint ?? a.entrypoint
          a.version = r.version ?? a.version
          a.title = r.title ?? a.title
          touch(a, r.timestamp)
          break
        }
        case 'api_usage': {
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            bump('api_message_missing_timestamp')
            break
          }
          // Absent source values are stored as NULL, never 0 or a guessed model.
          writer.upsertMessage({
            messageId: r.messageId,
            sessionId: r.sessionId,
            agentId: r.agentId,
            model: r.model,
            occurredAt: r.timestamp,
            input: r.inputTokens,
            output: r.outputTokens,
            cc5m: r.cacheCreation5mTokens,
            cc1h: r.cacheCreation1hTokens,
            cc: r.cacheCreationTokens,
            cacheRead: r.cacheReadTokens,
            thinking: r.thinkingTokens,
            webSearch: r.webSearchRequests,
            webFetch: r.webFetchRequests,
            stopReason: r.stopReason,
            effort: r.effort,
            skill: r.attributionSkill,
            mcpServer: r.mcpServer,
            requestId: r.requestId,
            speed: r.speed,
            serviceTier: r.serviceTier,
            inferenceGeo: r.inferenceGeo,
            claudeVersion: version
          })
          batchCounts.messages.add(r.messageId)
          break
        }
        case 'tool_use': {
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.messageId || !writer.messageExists(r.messageId)) {
            bump('tool_use_without_message')
            break
          }
          writer.upsertTool({
            toolUseId: r.toolUseId,
            messageId: r.messageId,
            sessionId: r.sessionId,
            agentId: r.agentId,
            toolName: r.toolName,
            occurredAt: r.timestamp,
            hash: r.filePathHash,
            skillName: r.skillName
          })
          batchCounts.tools.add(r.toolUseId)
          break
        }
        case 'tool_result':
          touch(aggFor(r.sessionId), r.timestamp)
          writer.toolResult({
            toolUseId: r.toolUseId,
            isError: r.isError === null ? null : r.isError ? 1 : 0,
            interrupted: r.interrupted === null ? null : r.interrupted ? 1 : 0
          })
          break
        case 'permission':
          touch(aggFor(r.sessionId), r.timestamp)
          if (r.toolUseId) {
            writer.permission({
              toolUseId: r.toolUseId,
              decision: r.decision,
              source: r.source,
              humanRejected: r.humanRejected ? 1 : 0
            })
          }
          break
        case 'human_prompt':
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            bump('turn_missing_timestamp')
            break
          }
          writer.insertTurn({
            turnId: r.uuid,
            sessionId: r.sessionId,
            at: r.timestamp,
            len: r.promptLengthChars,
            gitBranch: r.gitBranch
          })
          batchCounts.turns.add(r.uuid)
          break
        case 'turn_duration':
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            batchCounts.turnDurationsUnlinked++
            break
          }
          if (
            writer.turnDuration({
              sessionId: r.sessionId,
              at: r.timestamp,
              durationMs: r.durationMs,
              messageCount: r.messageCount
            }) === 0
          )
            batchCounts.turnDurationsUnlinked++
          break
        case 'compaction':
          touch(aggFor(r.sessionId), r.timestamp)
          if (!r.timestamp) {
            bump('compaction_missing_timestamp')
            break
          }
          writer.insertCompaction({
            id: r.uuid,
            sessionId: r.sessionId,
            agentId: r.agentId,
            at: r.timestamp,
            trigger: r.trigger,
            preTokens: r.preTokens,
            postTokens: r.postTokens
          })
          break
        case 'cost_state':
          aggFor(r.sessionId)
          costs.push(r)
          break
      }
    }
    const bump = (reason: string): void => {
      batchCounts.linesSkipped[reason] = (batchCounts.linesSkipped[reason] ?? 0) + 1
    }

    const processBatch = transactional(db, (batch: typeof pending) => {
      batchCounts = newBatchCounts()
      for (const l of batch) {
        lineNo++
        if (l.text.trim() === '') continue
        const res = parseLine(l.text, ctx)
        if (res.kind === 'error') {
          if (isDriftReason(res.reason)) drift = true
          errorCount++
          batchCounts.errorLineCount++
          if (summary.errors.length + batchCounts.errors.length < ERROR_CAP) {
            batchCounts.errors.push({
              file: f.path,
              line: lineNo,
              offset: l.offset,
              reason: res.reason
            })
          }
          continue
        }
        if (res.kind === 'skipped') {
          if (isDriftReason(res.reason)) drift = true
          bump(res.reason)
          continue
        }
        batchCounts.recordsParsed += res.records.length
        if (res.version) {
          version = res.version
          if (!isTestedVersion(res.version)) untestedVersion = true
        }
        for (const r of res.records) handle(r)
      }
      for (const [sessionId, a] of sessionAggs) {
        writer.updateSession({ sessionId, ...a })
      }
      sessionAggs.clear()
      for (const c of costs) {
        writer.updateCostState({
          sessionId: c.sessionId,
          apiDurationMs: c.apiDurationMs,
          linesAdded: c.linesAdded,
          linesRemoved: c.linesRemoved,
          startTime: c.startTime
        })
      }
      costs.length = 0
      consumed = batch[batch.length - 1].end
      writer.checkpoint({ path: f.path, bytesRead: consumed, errorCount })
    })

    /** Called only after `processBatch` returned, i.e. the batch committed. */
    const mergeBatch = (): void => {
      const b = batchCounts
      summary.recordsParsed += b.recordsParsed
      summary.errorLineCount += b.errorLineCount
      summary.turnDurationsUnlinked += b.turnDurationsUnlinked
      for (const [reason, n] of Object.entries(b.linesSkipped)) {
        summary.linesSkipped[reason] = (summary.linesSkipped[reason] ?? 0) + n
      }
      summary.errors.push(...b.errors)
      for (const sid of b.sessions) {
        if (!seenSessions.has(sid)) {
          seenSessions.add(sid)
          summary.sessionsUpserted++
        }
      }
      for (const id of b.messages) seenMessages.add(id)
      for (const id of b.tools) seenTools.add(id)
      for (const id of b.turns) seenTurns.add(id)
    }

    const bytesBefore = bytesDone
    const flush = (): void => {
      if (pending.length === 0) return
      const batch = pending
      pending = []
      processBatch(batch)
      mergeBatch()
      bytesDone = bytesBefore + (consumed - start)
      progress()
    }

    // Read in 1 MiB chunks (bounded memory). Only complete lines are consumed: a trailing partial line stays
    // unread and the checkpoint stops at the last newline. Reads stop at the size seen by stat.
    if (st.size > start) {
      const fd = openSync(f.path, 'r')
      try {
        const chunk = Buffer.allocUnsafe(1 << 20)
        let carry: Buffer = Buffer.alloc(0)
        let pos = start
        let carryOffset = start
        read: while (pos < st.size) {
          const n = readSync(fd, chunk, 0, Math.min(chunk.length, st.size - pos), pos)
          if (n <= 0) break
          pos += n
          const buf = carry.length
            ? Buffer.concat([carry, chunk.subarray(0, n)])
            : chunk.subarray(0, n)
          let from = 0
          let nl: number
          while ((nl = buf.indexOf(0x0a, from)) !== -1) {
            pending.push({
              text: buf.toString('utf8', from, nl),
              offset: carryOffset + from,
              end: carryOffset + nl + 1
            })
            from = nl + 1
            if (pending.length >= batchSize) {
              flush()
              if (cancelRequested()) {
                cancelled = true
                pending = []
                break read
              }
            }
          }
          carryOffset += from
          carry = Buffer.from(buf.subarray(from))
        }
        if (!cancelled) flush()
      } finally {
        closeSync(fd)
      }
    }

    // Cancelled: batches so far are committed with their checkpoints; leave the source row as is so a
    // later run resumes from bytes_read.
    if (cancelled) return false

    const finish = transactional(db, () => {
      writer.finishSource({
        path: f.path,
        kind: f.kind,
        sessionId: f.sessionId,
        size: st.size,
        mtime: st.mtime,
        bytesRead: consumed,
        version,
        status: drift ? 'partial' : 'ok',
        errorCount,
        now: new Date().toISOString()
      })
      if (f.agentId !== undefined) importRun(f, f.agentId)
    })
    finish()
    if (untestedVersion) summary.filesUntestedVersion++
    bytesDone = bytesBefore + (st.size - start)
    return true
  }

  summary.apiMessagesUpserted = seenMessages.size
  summary.toolEventsUpserted = seenTools.size
  summary.turnsUpserted = seenTurns.size
  summary.touchedSessionIds = seenSessions.size > TOUCHED_SESSIONS_CAP ? null : [...seenSessions]
  summary.durationMs = Date.now() - t0
  return summary
}
