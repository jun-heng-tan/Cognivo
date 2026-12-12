// Builds the readable transcript of one session from Claude Code's own file (spec §3.1, §7.2). Text is held in memory
// in main only: never stored, never logged. The file decides which turns exist; the database supplies the figures
// (D30), and a call's outcome, response cost and share come from stored tool events (D28).
import type Database from 'better-sqlite3'
import { classifyRecord, isTypedPrompt } from '@main/domains/importer/parser'
import type { Classified } from '@main/domains/importer/parser'
import type {
  CallRow,
  EntryKind,
  TranscriptEntry,
  TranscriptToolInput,
  TurnFigureRow,
  TurnSummary
} from '@shared/ipc-contract'
import type { ScopedLogger } from '@main/logging/logger'
import { callRows, loadSessionFacts } from '@main/domains/sessions/calls'
import { mcpServerOf } from '@main/domains/sessions/figures'
import { readSubagentDescriptions } from '@main/domains/sessions/subagent-descriptions'
import { turnFigures } from '@main/domains/sessions/turns'
import { locateSubagent } from './locate'
import type { Located } from './locate'
import { readRecords } from './read'

/** Characters kept of one tool output or Write body; the rest is cut and flagged. */
export const MAX_OUTPUT = 200_000
const MAX_SUMMARY = 300
const MAX_PREVIEW = 200
const SUMMARY_KEYS = ['file_path', 'command', 'pattern', 'url', 'description', 'skill']

type ToolEntry = Extract<TranscriptEntry, { kind: 'tool' }>
type SubagentEntry = Extract<TranscriptEntry, { kind: 'subagent' }>

export interface Group {
  turnId: string | null
  entries: TranscriptEntry[]
  kinds: EntryKind[]
  /** Lowercase text of every string `transcript:turn` returns for this group (nested subagent entries excluded). */
  search: string
}

export interface Transcript {
  sessionId: string
  /** "Session start" first (only when it has entries), then the turns in file order. */
  groups: Group[]
  byTurn: Map<string | null, Group>
  summaries: TurnSummary[]
  /** Tool calls per tool over the whole session, most called first. */
  toolCounts: { tool: string; calls: number }[]
  /** Lines that were not JSON objects. */
  skippedLines: number
  /** Subagent entries whose file is read (or being read). */
  resolving: WeakMap<SubagentEntry, Promise<void>>
  rows: Map<string, CallRow>
  descriptions?: Promise<Record<string, string | null>>
}

const cut = (s: string, max: number): [string, boolean] =>
  s.length > max ? [s.slice(0, max), true] : [s, false]

const strOf = (v: unknown): string | null => (typeof v === 'string' ? v : null)

function toolInput(tool: string, input: Record<string, unknown>): TranscriptToolInput {
  const key = SUMMARY_KEYS.find((k) => typeof input[k] === 'string')
  const out: TranscriptToolInput = {
    summary: key === undefined ? '' : cut(input[key] as string, MAX_SUMMARY)[0]
  }
  const edits = (pairs: unknown[]): { old: string; new: string }[] =>
    pairs.flatMap((p) => {
      const e = typeof p === 'object' && p !== null ? (p as Record<string, unknown>) : {}
      const o = strOf(e.old_string)
      const n = strOf(e.new_string)
      return o === null || n === null
        ? []
        : [{ old: cut(o, MAX_OUTPUT)[0], new: cut(n, MAX_OUTPUT)[0] }]
    })
  if (tool === 'Edit') out.edit = edits([input])
  else if (tool === 'MultiEdit' && Array.isArray(input.edits)) out.edit = edits(input.edits)
  else if (tool === 'Write' && typeof input.content === 'string') {
    out.write = cut(input.content, MAX_OUTPUT)[0]
  }
  return out
}

/** Turns classified items into entries, pairing each tool call with its result across the whole file. */
function createEntryBuilder(rows: Map<string, CallRow>) {
  const calls = new Map<string, { entry: ToolEntry; messageId: string | null }>()
  const results = new Map<string, { isError: boolean | null; text: string }>()
  const perMessage = new Map<string, number>()
  const agentCalls = new Set<string>()

  function add(c: Classified, out: TranscriptEntry[]): void {
    const last = out[out.length - 1]
    switch (c.kind) {
      case 'prompt':
      case 'text':
      case 'thinking':
      case 'notification':
        out.push({ kind: c.kind, text: c.text })
        return
      case 'injected':
        out.push({ kind: 'injected', label: c.label, text: c.text })
        return
      case 'slash':
        if (c.command === null) {
          if (last?.kind === 'slash' && last.output === null) last.output = c.output
          else out.push({ kind: 'slash', command: '', args: '', output: c.output })
        } else {
          out.push({ kind: 'slash', command: c.command, args: c.args, output: null })
        }
        return
      case 'compaction':
        if (c.isSummary) {
          if (last?.kind === 'compaction' && last.summary === null) last.summary = c.summary
          else {
            out.push({
              kind: 'compaction',
              trigger: null,
              preTokens: null,
              postTokens: null,
              summary: c.summary
            })
          }
        } else {
          out.push({
            kind: 'compaction',
            trigger: c.trigger,
            preTokens: c.preTokens,
            postTokens: c.postTokens,
            summary: null
          })
        }
        return
      case 'system':
        out.push({ kind: 'system', subtype: c.subtype, text: c.text })
        return
      case 'tool_result':
        results.set(c.toolUseId, { isError: c.isError, text: c.text })
        return
      case 'tool_call': {
        const run = rows.get(c.toolUseId)?.run
        if (run) {
          agentCalls.add(c.toolUseId)
          out.push({
            kind: 'subagent',
            callKey: c.toolUseId,
            agentId: run.agentId,
            agentType: run.agentType,
            description: null,
            run,
            entries: null
          })
          return
        }
        const entry: ToolEntry = {
          kind: 'tool',
          callKey: c.toolUseId,
          tool: c.tool,
          mcpServer: mcpServerOf(c.tool),
          at: c.at,
          input: toolInput(c.tool, c.input),
          output: null,
          outputTruncated: false,
          outcome: 'unknown',
          responseCost: { value: null, label: 'estimated', reason: 'not_synced' },
          sharedBy: 1
        }
        calls.set(c.toolUseId, { entry, messageId: c.messageId })
        if (c.messageId) perMessage.set(c.messageId, (perMessage.get(c.messageId) ?? 0) + 1)
        out.push(entry)
      }
    }
  }

  /** Fills every tool entry from its result and the stored row; returns the results that matched no call. */
  function finish(): number {
    for (const [id, { entry, messageId }] of calls) {
      const result = results.get(id)
      if (result) [entry.output, entry.outputTruncated] = cut(result.text, MAX_OUTPUT)
      const row = rows.get(id)
      if (row) {
        entry.outcome = row.outcome
        entry.responseCost = row.responseCost
        entry.sharedBy = row.sharedBy
      } else {
        // Not synced yet (D30): the outcome is the file's, the cost is not available.
        entry.outcome =
          result?.isError === true ? 'errored' : result?.isError === false ? 'succeeded' : 'unknown'
        entry.sharedBy = messageId ? (perMessage.get(messageId) ?? 1) : 1
      }
    }
    let orphans = 0
    for (const id of results.keys()) if (!calls.has(id) && !agentCalls.has(id)) orphans++
    return orphans
  }
  return { add, finish }
}

/** Every string `transcript:turn` returns for these entries, lowercase, for find; NUL-joined so no match spans two. */
function searchText(entries: TranscriptEntry[]): string {
  const parts: string[] = []
  for (const e of entries) {
    switch (e.kind) {
      case 'prompt':
      case 'text':
      case 'thinking':
      case 'notification':
        parts.push(e.text)
        break
      case 'injected':
        parts.push(e.text)
        break
      case 'slash':
        parts.push(e.command, e.args, e.output ?? '')
        break
      case 'compaction':
        parts.push(e.summary ?? '')
        break
      case 'system':
        parts.push(e.text ?? '')
        break
      case 'tool':
        parts.push(e.input.summary, e.output ?? '')
        for (const p of e.input.edit ?? []) parts.push(p.old, p.new)
        parts.push(e.input.write ?? '')
        break
      case 'subagent':
        break
    }
  }
  return parts.join('\0').toLowerCase()
}

/** The turn's prompt, or the slash command that started it (`/graphify args`); empty for Session start. */
function previewOf(g: Group): string {
  if (g.turnId === null) return ''
  const e = g.entries.find((x) => x.kind === 'prompt' || (x.kind === 'slash' && x.command !== ''))
  const text = e?.kind === 'prompt' ? e.text : e?.kind === 'slash' ? `${e.command} ${e.args}` : ''
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_PREVIEW)
}

/** The importer's rule for a stored turn (a typed prompt with a timestamp), so turn ids match `turns.turn_id`. */
const startsTurn = (
  rec: Record<string, unknown>
): rec is Record<string, unknown> & { uuid: string } =>
  isTypedPrompt(rec) && typeof rec.timestamp === 'string' && rec.timestamp !== ''

/** Reads the main file and builds every group. The caller closes the handle. */
export async function buildTranscript(
  db: Database.Database,
  sessionId: string,
  file: Extract<Located, { ok: true }>,
  log: ScopedLogger
): Promise<Transcript> {
  const t0 = Date.now()
  const rows = new Map(callRows(loadSessionFacts(db, sessionId)).map((r) => [r.toolUseId, r]))
  const figures = new Map<string | null, TurnFigureRow>(
    (turnFigures(db, sessionId)?.rows ?? []).map((r) => [r.turnId, r])
  )

  const builder = createEntryBuilder(rows)
  interface Draft {
    turnId: string | null
    entries: TranscriptEntry[]
    kinds: Set<EntryKind>
  }
  const start: Draft = { turnId: null, entries: [], kinds: new Set() }
  const turns: Draft[] = []
  const seen = new Set<string>()
  let current = start
  const stats = await readRecords(file.handle, (rec) => {
    // Any record the importer stored as a turn starts one, whatever it is shown as (a slash command, ...).
    const typed = startsTurn(rec)
    if (typed && !seen.has(rec.uuid)) {
      seen.add(rec.uuid)
      current = { turnId: rec.uuid, entries: [], kinds: new Set() }
      turns.push(current)
    }
    // A subagent's own records are read from its file, not from here.
    if (rec.isSidechain === true && !typed) return
    for (const c of classifyRecord(rec)) {
      // The turn's length is already a stored figure; the record itself says nothing to read.
      if (c.kind === 'system' && c.subtype === 'turn_duration') continue
      current.kinds.add(c.kind)
      builder.add(c, current.entries)
    }
  })
  const orphans = builder.finish()

  const drafts = start.entries.length > 0 ? [start, ...turns] : turns
  const groups: Group[] = drafts.map((d) => ({
    turnId: d.turnId,
    entries: d.entries,
    kinds: [...d.kinds],
    search: searchText(d.entries)
  }))
  const summaries: TurnSummary[] = groups.map((g, i) => {
    const row = figures.get(g.turnId) ?? null
    return {
      turnId: g.turnId,
      number: g.turnId === null ? null : (row?.number ?? i + (start.entries.length > 0 ? 0 : 1)),
      preview: previewOf(g),
      kinds: g.kinds,
      entries: g.entries.length,
      figures: row
    }
  })
  const perTool = new Map<string, number>()
  for (const s of summaries)
    for (const t of s.figures?.tools ?? [])
      perTool.set(t.name, (perTool.get(t.name) ?? 0) + t.calls)
  const toolCounts = [...perTool]
    .map(([tool, calls]) => ({ tool, calls }))
    .sort((a, b) => b.calls - a.calls || a.tool.localeCompare(b.tool))
  log.info('transcript.build', {
    lines: stats.lines,
    badLines: stats.badLines,
    orphans,
    turns: turns.length,
    ms: Date.now() - t0
  })
  return {
    sessionId,
    groups,
    byTurn: new Map(groups.map((g) => [g.turnId, g])),
    summaries,
    toolCounts,
    skippedLines: stats.badLines,
    resolving: new WeakMap(),
    rows
  }
}

/** The entries of one subagent file, built the same way (no turns). */
async function buildSubagent(
  file: Extract<Located, { ok: true }>,
  rows: Map<string, CallRow>
): Promise<TranscriptEntry[]> {
  const builder = createEntryBuilder(rows)
  const entries: TranscriptEntry[] = []
  await readRecords(file.handle, (rec) => {
    for (const c of classifyRecord(rec)) builder.add(c, entries)
  })
  builder.finish()
  return entries
}

/**
 * Reads the subagent files behind these Agent entries, once per entry (D26: lazy, memoised). Memoising by entry, not
 * agent id, means a call only ever waits on its own nested runs, so two files that name each other cannot deadlock.
 * A file that cannot be read leaves `entries` null with the reason.
 */
export async function resolveSubagents(
  db: Database.Database,
  transcript: Transcript,
  entries: TranscriptEntry[],
  sourceRoots: string[],
  chain: ReadonlySet<string> = new Set()
): Promise<void> {
  const pending: Promise<void>[] = []
  for (const e of entries) {
    if (e.kind !== 'subagent' || chain.has(e.agentId)) continue
    let p = transcript.resolving.get(e)
    if (!p) {
      p = resolveOne(db, transcript, e, sourceRoots, chain)
      transcript.resolving.set(e, p)
    }
    pending.push(p)
  }
  await Promise.all(pending)
}

async function resolveOne(
  db: Database.Database,
  transcript: Transcript,
  entry: SubagentEntry,
  sourceRoots: string[],
  chain: ReadonlySet<string>
): Promise<void> {
  // A failed read leaves the descriptions empty rather than failing every later call on this transcript.
  transcript.descriptions ??= readSubagentDescriptions(db, transcript.sessionId, sourceRoots).catch(
    () => ({})
  )
  entry.description = (await transcript.descriptions)[entry.agentId] ?? null
  const file = await locateSubagent(db, transcript.sessionId, entry.agentId, sourceRoots)
  if (!file.ok) {
    entry.missing = file.reason
    return
  }
  try {
    entry.entries = await buildSubagent(file, transcript.rows)
  } catch {
    entry.missing = 'unreadable'
  } finally {
    await file.handle.close().catch(() => undefined)
  }
  // A run that lists itself or an ancestor is not followed again, so a bad file cannot make a loop.
  await resolveSubagents(
    db,
    transcript,
    entry.entries ?? [],
    sourceRoots,
    new Set([...chain, entry.agentId])
  )
}

/** Turns whose text contains the query (case-insensitive), with the number of matches, in turn order. */
export function findInTranscript(
  transcript: Transcript,
  query: string
): { turnId: string | null; count: number }[] {
  const q = query.toLowerCase()
  const out: { turnId: string | null; count: number }[] = []
  for (const g of transcript.groups) {
    let count = 0
    for (let i = g.search.indexOf(q); i >= 0; i = g.search.indexOf(q, i + q.length)) count++
    if (count > 0) out.push({ turnId: g.turnId, count })
  }
  return out
}
