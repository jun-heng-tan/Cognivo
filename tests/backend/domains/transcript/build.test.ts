import { appendFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  MAX_OUTPUT,
  findInTranscript,
  resolveSubagents
} from '../../../../src/main/domains/transcript/build'
import { clearTranscripts, getTranscript } from '../../../../src/main/domains/transcript/cache'
import type { Transcript } from '../../../../src/main/domains/transcript/build'
import type { TranscriptEntry } from '../../../../src/shared/ipc-contract'
import { importHistory } from '../../../../src/main/domains/importer'
import { SESSION, createTranscriptEnv } from './fixture'
import type { TranscriptEnv } from './fixture'

let env: TranscriptEnv
beforeEach(() => {
  clearTranscripts()
  env = createTranscriptEnv()
})
afterEach(() => env.cleanup())

async function load(): Promise<Transcript> {
  const r = await getTranscript(env.db, SESSION, [env.root], env.log)
  if (r.status !== 'ok') throw new Error('transcript missing')
  return r.transcript
}
const tool = (entries: TranscriptEntry[], id: string) => {
  const e = entries.find((x) => x.kind === 'tool' && x.callKey === id)
  if (!e || e.kind !== 'tool') throw new Error(`no tool ${id}`)
  return e
}
const line = (o: unknown): string => JSON.stringify(o) + '\n'
const typed = (uuid: string, ts: string, text: string) =>
  line({
    type: 'user',
    uuid,
    timestamp: ts,
    sessionId: SESSION,
    origin: { kind: 'human' },
    message: { role: 'user', content: text }
  })

describe('buildTranscript', () => {
  it('lists the turns of the file with the stored turn ids, in order, after the Session start group', async () => {
    const t = await load()
    const stored = env.db
      .prepare('SELECT turn_id FROM turns WHERE session_id = ? ORDER BY prompted_at, rowid')
      .all(SESSION) as { turn_id: string }[]
    expect(t.summaries.map((s) => s.turnId)).toEqual([null, ...stored.map((r) => r.turn_id)])
    expect(stored.map((r) => r.turn_id)).toEqual(['ut1', 'ut2', 'ut3'])
    expect(t.summaries.map((s) => s.number)).toEqual([null, 1, 2, 3])
    // Stored figures join by turn id; the start group has none here (no responses or calls land in it).
    expect(t.summaries.map((s) => s.figures !== null)).toEqual([false, true, true, true])
  })

  it('starts a turn from a human-origin slash command, with the stored turn id, but not from a built-in one', async () => {
    const user = (uuid: string, ts: string, content: string, extra: object = {}) =>
      line({
        type: 'user',
        uuid,
        timestamp: ts,
        sessionId: SESSION,
        message: { role: 'user', content },
        ...extra
      })
    // As Claude Code writes them: a skill command has a human origin; /model and its output have none.
    appendFileSync(
      env.mainFile,
      user(
        'us1',
        '2026-10-01T10:06:00.000Z',
        '<command-message>graphify</command-message>\n<command-name>/graphify</command-name>\n<command-args>SECRET_SKILL_ARGS</command-args>',
        { origin: { kind: 'human' } }
      ) +
        user('um1', '2026-10-01T10:06:10.000Z', '<command-name>/model</command-name>') +
        user('um2', '2026-10-01T10:06:11.000Z', '<local-command-stdout>set</local-command-stdout>')
    )
    importHistory(env.db, { sources: [env.root], retentionDays: null })
    const stored = (
      env.db
        .prepare('SELECT turn_id FROM turns WHERE session_id = ? ORDER BY prompted_at, rowid')
        .all(SESSION) as { turn_id: string }[]
    ).map((r) => r.turn_id)
    expect(stored).toEqual(['ut1', 'ut2', 'ut3', 'us1'])
    const t = await load()
    expect(t.summaries.map((s) => s.turnId)).toEqual([null, ...stored])
    const last = t.summaries[t.summaries.length - 1]
    expect(last).toMatchObject({ preview: '/graphify SECRET_SKILL_ARGS', kinds: ['slash'] })
    expect(last.figures).not.toBeNull()
    expect(t.byTurn.get('us1')!.entries).toEqual([
      { kind: 'slash', command: '/graphify', args: 'SECRET_SKILL_ARGS', output: null },
      { kind: 'slash', command: '/model', args: '', output: 'set' }
    ])
  })

  it('puts what comes before the first prompt in Session start, and never starts a turn from it', async () => {
    const t = await load()
    const start = t.byTurn.get(null)!
    expect(start.kinds).toEqual(expect.arrayContaining(['slash', 'injected']))
    expect(start.entries.map((e) => e.kind)).toEqual(['slash', 'injected', 'injected'])
    expect(t.summaries[0].preview).toBe('')
    expect(t.summaries[0].entries).toBe(3)
  })

  it('merges slash output into its slash entry', async () => {
    const t = await load()
    expect(t.byTurn.get(null)!.entries[0]).toEqual({
      kind: 'slash',
      command: '/model',
      args: 'SECRET_SLASH_ARGS',
      output: 'SECRET_SLASH_OUT'
    })
  })

  it('keeps a task notification and an interruption inside the turn', async () => {
    const t = await load()
    const kinds = t.byTurn.get('ut1')!.entries.map((e) => e.kind)
    expect(kinds).toContain('notification')
    expect(kinds).toContain('injected')
    expect(t.summaries).toHaveLength(4)
  })

  it('pairs tool results with their calls across the file, and counts a result with no call', async () => {
    const t = await load()
    const entries = t.byTurn.get('ut1')!.entries
    expect(tool(entries, 'toolu_read').output).toBe('SECRET_READ_OUTPUT')
    expect(tool(entries, 'toolu_bash').output).toBe('SECRET_BASH_FAIL')
    expect(env.logged.join('')).toContain('"orphans":1')
    expect(env.logged.join('')).toContain('"badLines":1')
    expect(t.skippedLines).toBe(1)
  })

  it('takes outcome, response cost and sharedBy from the database even when the file disagrees (D28)', async () => {
    env.db.prepare("UPDATE tool_events SET is_error = 1 WHERE tool_use_id = 'toolu_read'").run()
    const t = await load()
    const read = tool(t.byTurn.get('ut1')!.entries, 'toolu_read')
    expect(read.outcome).toBe('errored') // the file's result says is_error false
    expect(read.sharedBy).toBe(2)
    expect(read.responseCost.reason).not.toBe('not_synced')
    expect(tool(t.byTurn.get('ut1')!.entries, 'toolu_edit').outcome).toBe('rejected')
  })

  it('shows a turn written after the last sync without figures, and its calls as not synced (D30)', async () => {
    appendFileSync(env.mainFile, typed('ut4', '2026-10-01T10:04:00.000Z', 'SECRET_PROMPT_FOUR'))
    appendFileSync(
      env.mainFile,
      line({
        type: 'assistant',
        uuid: 'a10',
        timestamp: '2026-10-01T10:04:01.000Z',
        sessionId: SESSION,
        message: {
          id: 'msg_new',
          content: [{ type: 'tool_use', id: 'toolu_new', name: 'Bash', input: { command: 'x' } }]
        }
      })
    )
    appendFileSync(
      env.mainFile,
      line({
        type: 'user',
        uuid: 'u11',
        timestamp: '2026-10-01T10:04:02.000Z',
        sessionId: SESSION,
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_new', is_error: true, content: 'bad' }
          ]
        }
      })
    )
    const t = await load()
    const last = t.summaries[t.summaries.length - 1]
    expect(last.turnId).toBe('ut4')
    expect(last.figures).toBeNull()
    expect(last.number).toBe(4)
    const call = tool(t.byTurn.get('ut4')!.entries, 'toolu_new')
    expect(call.outcome).toBe('errored')
    expect(call.responseCost).toEqual({ value: null, label: 'estimated', reason: 'not_synced' })
  })

  it('cuts a tool output at 200 KB and flags it', async () => {
    appendFileSync(env.mainFile, typed('ut5', '2026-10-01T10:05:00.000Z', 'big'))
    appendFileSync(
      env.mainFile,
      line({
        type: 'assistant',
        uuid: 'a11',
        timestamp: '2026-10-01T10:05:01.000Z',
        message: {
          id: 'msg_big',
          content: [{ type: 'tool_use', id: 'toolu_big', name: 'Read', input: { file_path: '/a' } }]
        }
      })
    )
    appendFileSync(
      env.mainFile,
      line({
        type: 'user',
        uuid: 'u12',
        timestamp: '2026-10-01T10:05:02.000Z',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'toolu_big', content: 'x'.repeat(MAX_OUTPUT + 5) }
          ]
        }
      })
    )
    const t = await load()
    const big = tool(t.byTurn.get('ut5')!.entries, 'toolu_big')
    expect(big.output).toHaveLength(MAX_OUTPUT)
    expect(big.outputTruncated).toBe(true)
    expect(tool(t.byTurn.get('ut1')!.entries, 'toolu_read').outputTruncated).toBe(false)
  })

  it('keeps Edit old and new, and the Write body, in the tool input', async () => {
    const t = await load()
    const edit = tool(t.byTurn.get('ut1')!.entries, 'toolu_edit')
    expect(edit.input).toEqual({
      summary: '/home/test/project/SECRET_EDIT.ts',
      edit: [{ old: 'SECRET_OLD', new: 'SECRET_NEW' }]
    })
    const write = tool(t.byTurn.get('ut2')!.entries, 'toolu_write')
    expect(write.input.write).toBe('SECRET_WRITE_BODY')
    expect(tool(t.byTurn.get('ut1')!.entries, 'toolu_bash').input.summary).toBe('SECRET_COMMAND')
  })

  it('attaches a compaction summary to the boundary before it', async () => {
    const t = await load()
    const c = t.byTurn.get('ut2')!.entries.filter((e) => e.kind === 'compaction')
    expect(c).toEqual([
      {
        kind: 'compaction',
        trigger: 'auto',
        preTokens: 150000,
        postTokens: 9000,
        summary: 'SECRET_COMPACT_SUMMARY'
      }
    ])
  })

  it('does not show turn_duration records', async () => {
    const t = await load()
    expect(t.groups.flatMap((g) => g.entries).some((e) => e.kind === 'system')).toBe(false)
    expect(t.byTurn.get('ut3')!.kinds).toEqual(['prompt', 'text'])
  })

  it('reads a subagent file lazily, once, with its description', async () => {
    const t = await load()
    const entries = t.byTurn.get('ut2')!.entries
    const sub = entries.find((e) => e.kind === 'subagent')
    expect(sub).toMatchObject({
      agentId: 'ag1',
      agentType: 'Explore',
      entries: null,
      description: null
    })
    await resolveSubagents(env.db, t, entries, [env.root])
    await resolveSubagents(env.db, t, entries, [env.root])
    if (sub?.kind !== 'subagent') throw new Error('no subagent')
    expect(sub.description).toBe('SECRET_AGENT_META_DESC')
    expect(sub.entries?.map((e) => e.kind)).toEqual(['prompt', 'tool', 'text'])
    expect(sub.entries?.[1]).toMatchObject({ kind: 'tool', output: 'SECRET_SUB_GREP_OUT' })
  })

  it('finishes when two subagent files name each other (no deadlock, no loop)', async () => {
    const t = await load()
    const a = t.byTurn.get('ut2')!.entries.find((e) => e.kind === 'subagent')
    if (a?.kind !== 'subagent') throw new Error('no subagent')
    // A second run, ag2, called by toolu_b; ag1's file calls toolu_b and ag2's file calls ag1's toolu_agent.
    const row = t.rows.get('toolu_agent')!
    t.rows.set('toolu_b', { ...row, toolUseId: 'toolu_b', run: { ...row.run!, agentId: 'ag2' } })
    const sub2 = env.subFile.replace('agent-ag1', 'agent-ag2')
    const agentCall = (id: string) =>
      line({
        type: 'assistant',
        message: { id: `m_${id}`, content: [{ type: 'tool_use', id, name: 'Agent', input: {} }] }
      })
    appendFileSync(env.subFile, agentCall('toolu_b'))
    appendFileSync(sub2, agentCall('toolu_agent'))
    env.db
      .prepare(
        `INSERT INTO source_files (path, kind, session_id, size_bytes, mtime_ms, bytes_read, status, error_count, last_imported_at)
         VALUES (?, 'subagent', ?, 0, 0, 0, 'ok', 0, 'x')`
      )
      .run(sub2, SESSION)
    const b: TranscriptEntry = { ...a, callKey: 'toolu_b', agentId: 'ag2', entries: null }
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('deadlock')), 2000)
    )
    await Promise.race([resolveSubagents(env.db, t, [a, b], [env.root]), timeout])
    const nested = (e: TranscriptEntry | undefined) =>
      e?.kind === 'subagent' ? e.entries?.find((x) => x.kind === 'subagent') : undefined
    // Each run shows the other nested once; the chain back to itself is not followed.
    expect(nested(a)).toMatchObject({ agentId: 'ag2' })
    expect(nested(nested(a))).toMatchObject({ agentId: 'ag1', entries: null })
    expect(nested(b)).toMatchObject({ agentId: 'ag1' })
  })

  it('marks a subagent whose file is gone as missing', async () => {
    const t = await load()
    const { rmSync } = await import('node:fs')
    rmSync(env.subFile)
    const entries = t.byTurn.get('ut2')!.entries
    await resolveSubagents(env.db, t, entries, [env.root])
    expect(entries.find((e) => e.kind === 'subagent')).toMatchObject({
      entries: null,
      missing: 'file_missing'
    })
  })

  it('finds text case-insensitively and counts matches per turn, in turn order', async () => {
    const t = await load()
    expect(findInTranscript(t, 'secret_find')).toEqual([
      { turnId: 'ut1', count: 2 },
      { turnId: 'ut3', count: 1 }
    ])
    expect(findInTranscript(t, 'SECRET_OLD')).toEqual([{ turnId: 'ut1', count: 1 }])
    expect(findInTranscript(t, 'no such text')).toEqual([])
  })
})
