import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultHistoryRoot, importHistory } from '../../../../src/main/domains/importer'
import { openStore } from '../../../../src/main/store/connection'

const FIX = join(__dirname, '..', '..', '..', 'fixtures')
const SESSION = 'sess-0001'

let dir: string
let root: string
let db: Database.Database
let sessionFile: string
let subFile: string

const sha = (p: string): string => createHash('sha256').update(readFileSync(p)).digest('hex')
const count = (t: string): number =>
  (db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n
const counts = () => ({
  s: count('sessions'),
  m: count('api_messages'),
  t: count('tool_events'),
  u: count('turns'),
  f: count('source_files')
})
const dump = (): string => {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all() as { name: string }[]
  return tables.map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t.name}`).all())).join('\n')
}
const assistantLine = (id: string, ts: string, output = 2): string =>
  JSON.stringify({
    type: 'assistant',
    uuid: `u-${id}`,
    timestamp: ts,
    sessionId: SESSION,
    version: '2.1.308',
    message: {
      id,
      model: 'claude-sonnet-5-5',
      content: [{ type: 'text', text: 'x' }],
      usage: {
        input_tokens: 1,
        output_tokens: output,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0
      }
    }
  })

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cognivo-imp-'))
  root = join(dir, 'projects')
  const proj = join(root, '-home-test-project')
  mkdirSync(join(proj, SESSION, 'subagents'), { recursive: true })
  sessionFile = join(proj, `${SESSION}.jsonl`)
  subFile = join(proj, SESSION, 'subagents', 'agent-agent-xyz.jsonl')
  copyFileSync(join(FIX, 'sample-session-2.1.308.jsonl'), sessionFile)
  copyFileSync(join(FIX, 'sample-subagent-2.1.308.jsonl'), subFile)
  writeFileSync(join(proj, SESSION, 'subagents', 'agent-agent-xyz.meta.json'), '{"agentType":"x"}')
  db = openStore(join(dir, 'test.db'))
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('importHistory', () => {
  it('imports the fixtures with the expected rows and values', () => {
    const progress: number[] = []
    const s = importHistory(db, {
      retentionDays: null,
      sources: [root],
      onProgress: (p) => progress.push(p.filesDone)
    })
    expect(s.filesSeen).toBe(2)
    expect(s.filesImported).toBe(2)
    expect(s.filesSkipped).toBe(0)
    expect(s.filesFailed).toBe(0)
    expect(s.errorLineCount).toBe(0)
    expect(s.linesSkipped['unknown_type:brand-new-thing']).toBe(1)
    expect(progress.at(-1)).toBe(2)

    expect(count('sessions')).toBe(1)
    // msg_A (3 blocks => one row) plus the subagent message.
    const msgs = db.prepare('SELECT * FROM api_messages ORDER BY message_id').all() as Record<
      string,
      unknown
    >[]
    const a = msgs.find((m) => m.message_id === 'msg_A')!
    expect(a.input_tokens).toBe(100)
    expect(a.output_tokens).toBe(50)
    expect(a.cache_creation_tokens).toBe(30)
    expect(a.cache_read_tokens).toBe(20)
    expect(a.thinking_tokens).toBe(10)
    expect(a.skill).toBe('prototype')
    expect(a.mcp_server).toBe('docs')
    expect(a.agent_id).toBeNull()
    const sub = msgs.find((m) => m.message_id === 'msg_S1')!
    expect(sub.agent_id).toBe('agent-xyz')
    expect(sub.session_id).toBe(SESSION)
    expect(
      db.prepare("SELECT COUNT(*) n FROM api_messages WHERE message_id='msg_A'").get()
    ).toEqual({ n: 1 })

    const tools = db.prepare('SELECT * FROM tool_events ORDER BY tool_use_id').all() as Record<
      string,
      unknown
    >[]
    expect(tools.length).toBeGreaterThanOrEqual(2)
    const t2 = tools.find((t) => t.tool_use_id === 'toolu_2')!
    expect(t2.message_id).toBe('msg_A')
    expect(t2.is_error).toBe(1)
    expect(t2.permission_decision).toBe('reject')
    expect(t2.human_rejected).toBe(1)
    const t1 = tools.find((t) => t.tool_use_id === 'toolu_1')!
    expect(t1.permission_decision).toBe('accept')
    expect(t1.file_path_hash).toMatch(/^[0-9a-f]{16}$/)

    const sess = db.prepare('SELECT * FROM sessions').get() as Record<string, unknown>
    // cost-state feeds duration and lines only (cumulative counters, highest wins); never cost.
    expect(sess.measured_api_duration_ms).toBe(5000)
    expect(sess.measured_lines_added).toBe(7)
    expect(sess.title).toBe('Invented session title')
    expect(sess.cwd).toBe('/home/test/project')
    expect(sess.source_path).toBe(sessionFile)
    expect(sess.started_at).toBe('2026-10-01T10:00:00.000Z')

    const turn = db.prepare("SELECT * FROM turns WHERE turn_id='u1'").get() as Record<
      string,
      unknown
    >
    expect(turn.prompt_length_chars).toBe('SECRET_PROMPT_TEXT hello'.length)
    expect(turn.duration_ms).toBe(4000)
    expect(turn.message_count).toBe(6)
    expect(count('turns')).toBe(1)
    expect(s.turnDurationsUnlinked).toBe(0)

    const src = db.prepare('SELECT * FROM source_files ORDER BY path').all() as Record<
      string,
      unknown
    >[]
    // The session fixture holds one unknown record type on purpose, which is format drift: 'partial'.
    expect(src.map((r) => r.status)).toEqual(['partial', 'ok'])
    expect(src.map((r) => r.kind).sort()).toEqual(['session', 'subagent'])
    expect(src[0].bytes_read).toBe(src[0].size_bytes)
    expect(count('session_metrics')).toBe(0)
  })

  it('rerun is a no-op: files skipped, same rows and values', () => {
    importHistory(db, { retentionDays: null, sources: [root] })
    const before = dump()
    const c = counts()
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s.filesSkipped).toBe(2)
    expect(s.filesImported).toBe(0)
    expect(counts()).toEqual(c)
    expect(dump()).toBe(before)
  })

  it('forced re-read from 0 is idempotent', () => {
    importHistory(db, { retentionDays: null, sources: [root] })
    const before = dump().replace(/"last_imported_at":"[^"]*"/g, '')
    db.prepare('UPDATE source_files SET bytes_read = 0, size_bytes = 0, mtime_ms = 0').run()
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s.filesImported).toBe(2)
    expect(dump().replace(/"last_imported_at":"[^"]*"/g, '')).toBe(before)
  })

  it('merges cost-state duration and lines with MAX, ignoring NULL and ignoring cost', () => {
    const cs = (o: Record<string, unknown>): string =>
      JSON.stringify({ type: 'cost-state', sessionId: SESSION, totalCostUSD: 9, ...o })
    const row = () =>
      db
        .prepare(
          'SELECT measured_api_duration_ms d, measured_lines_added a, measured_lines_removed r FROM sessions'
        )
        .get()
    appendFileSync(
      sessionFile,
      cs({ totalAPIDuration: 9000, totalLinesAdded: 20, totalLinesRemoved: 4 }) + '\n'
    )
    importHistory(db, { retentionDays: null, sources: [root] })
    expect(row()).toEqual({ d: 9000, a: 20, r: 4 })
    // A later record with lower and missing values changes nothing.
    appendFileSync(sessionFile, cs({ totalAPIDuration: 100, totalLinesAdded: 1 }) + '\n')
    importHistory(db, { retentionDays: null, sources: [root] })
    expect(row()).toEqual({ d: 9000, a: 20, r: 4 })
    // A higher value wins, even from a record with a lower cost.
    appendFileSync(sessionFile, cs({ totalCostUSD: 0.01, totalAPIDuration: 12000 }) + '\n')
    importHistory(db, { retentionDays: null, sources: [root] })
    expect(row()).toEqual({ d: 12000, a: 20, r: 4 })
  })

  it('imports only appended lines on the next run', () => {
    importHistory(db, { retentionDays: null, sources: [root] })
    const bytesBefore = (
      db.prepare('SELECT bytes_read b FROM source_files WHERE path=?').get(sessionFile) as {
        b: number
      }
    ).b
    appendFileSync(sessionFile, assistantLine('msg_NEW', '2026-10-01T11:00:00.000Z') + '\n')
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s.filesImported).toBe(1)
    expect(s.filesSkipped).toBe(1)
    expect(s.apiMessagesUpserted).toBe(1)
    expect(s.recordsParsed).toBe(2) // session_meta + api_usage of the new line only
    expect(count('api_messages')).toBe(3)
    const row = db
      .prepare('SELECT bytes_read b, size_bytes z FROM source_files WHERE path=?')
      .get(sessionFile) as { b: number; z: number }
    expect(row.b).toBeGreaterThan(bytesBefore)
    expect(row.b).toBe(row.z)
  })

  it('leaves a trailing partial line unread until it is completed', () => {
    importHistory(db, { retentionDays: null, sources: [root] })
    const line = assistantLine('msg_P', '2026-10-01T12:00:00.000Z')
    const sizeBefore = readFileSync(sessionFile).length
    appendFileSync(sessionFile, line.slice(0, 40))
    importHistory(db, { retentionDays: null, sources: [root] })
    expect(count('api_messages')).toBe(2)
    const r = db.prepare('SELECT bytes_read b FROM source_files WHERE path=?').get(sessionFile) as {
      b: number
    }
    expect(r.b).toBe(sizeBefore)
    appendFileSync(sessionFile, line.slice(40) + '\n')
    importHistory(db, { retentionDays: null, sources: [root] })
    expect(count('api_messages')).toBe(3)
    expect(db.prepare("SELECT 1 FROM api_messages WHERE message_id='msg_P'").get()).toBeTruthy()
  })

  it('counts a corrupt line with file and line number and imports the rest', () => {
    const lines = readFileSync(sessionFile, 'utf8').split('\n')
    lines.splice(3, 0, '{not json')
    writeFileSync(sessionFile, lines.join('\n'))
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s.errorLineCount).toBe(1)
    expect(s.errors).toHaveLength(1)
    expect(s.errors[0]).toMatchObject({ file: sessionFile, line: 4, reason: 'invalid_json' })
    expect(count('api_messages')).toBe(2)
    expect(
      (
        db.prepare('SELECT error_count e FROM source_files WHERE path=?').get(sessionFile) as {
          e: number
        }
      ).e
    ).toBe(1)
  })

  it('caps the error list at 100 entries but counts all', () => {
    writeFileSync(sessionFile, 'bad\n'.repeat(150))
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s.errorLineCount).toBe(150)
    expect(s.errors).toHaveLength(100)
  })

  it('returns an empty summary when the root is missing', () => {
    const s = importHistory(db, { retentionDays: null, sources: [join(dir, 'nope')] })
    expect(s.filesSeen).toBe(0)
    expect(s.filesImported).toBe(0)
    expect(count('source_files')).toBe(0)
    expect(defaultHistoryRoot('/h')).toBe(join('/h', '.claude', 'projects'))
  })

  describe('version and format drift', () => {
    const fileRow = (p: string) =>
      db.prepare('SELECT status, claude_version v FROM source_files WHERE path=?').get(p) as {
        status: string
        v: string
      }

    // The shared session fixture has an unknown record type on purpose; drift tests start from a copy without it.
    const useCleanSession = (version = '2.1.308'): void => {
      const lines = readFileSync(sessionFile, 'utf8')
        .split('\n')
        .filter((l) => l !== '' && !l.includes('"type":"brand-new-thing"'))
      writeFileSync(
        sessionFile,
        lines.join('\n').replaceAll('"version":"2.1.308"', `"version":"${version}"`) + '\n'
      )
    }

    it('imports another Claude Code version as ok and counts it', () => {
      useCleanSession('3.0.1')
      const s = importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile)).toEqual({ status: 'ok', v: '3.0.1' })
      expect(count('api_messages')).toBeGreaterThan(0)
      expect(s.filesUntestedVersion).toBe(1)
    })

    it('does not count the tested version as untested', () => {
      useCleanSession()
      const s = importHistory(db, { retentionDays: null, sources: [root] })
      expect(s.filesUntestedVersion).toBe(0)
      expect(fileRow(sessionFile).status).toBe('ok')
    })

    it('imports the 2.2.0 fixture as ok', () => {
      copyFileSync(join(FIX, 'sample-session-2.2.0.jsonl'), sessionFile)
      const s = importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile)).toEqual({ status: 'ok', v: '2.2.0' })
      expect(s.filesUntestedVersion).toBe(1)
    })

    it('marks a file with an unknown record type partial but still imports it', () => {
      useCleanSession()
      appendFileSync(
        sessionFile,
        JSON.stringify({ type: 'brand-new-thing', sessionId: SESSION, version: '2.1.308' }) + '\n'
      )
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile).status).toBe('partial')
      expect(count('api_messages')).toBeGreaterThan(0)
    })

    it('keeps ok when the last line is half-written or invalid JSON', () => {
      useCleanSession()
      appendFileSync(sessionFile, '{"type":"assistant","sess\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile).status).toBe('ok')
    })

    it('stays partial when a partial file grows, and re-evaluates when it restarts from 0', () => {
      useCleanSession()
      appendFileSync(
        sessionFile,
        JSON.stringify({ type: 'brand-new-thing', sessionId: SESSION }) + '\n'
      )
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile).status).toBe('partial')

      appendFileSync(sessionFile, assistantLine('msg_grow', '2026-10-01T11:00:00.000Z') + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile).status).toBe('partial')

      // Shrinks below the checkpoint: re-read from 0 without the unknown record.
      copyFileSync(join(FIX, 'sample-session-2.2.0.jsonl'), sessionFile)
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile).status).toBe('ok')
    })
  })

  it('leaves the run counts at the committed batches when a later batch rolls back', () => {
    rmSync(subFile)
    const ts = '2026-10-01T10:00:00.000Z'
    const lines = [
      assistantLine('msg_1', ts),
      assistantLine('msg_2', ts),
      // Batch 1 ends with a skipped line; batch 2 has an unparsable line, a failing write and a good line.
      JSON.stringify({ type: 'brand-new-thing', sessionId: SESSION }),
      '{not json',
      assistantLine('msg_fail', ts),
      assistantLine('msg_3', ts)
    ]
    writeFileSync(sessionFile, lines.join('\n') + '\n')
    // Reference: the same file imported cleanly in one run, on a separate database.
    const ref = openStore(join(dir, 'ref.db'))
    const clean = importHistory(ref, { retentionDays: null, sources: [root], batchSize: 3 })
    ref.close()
    db.exec(
      `CREATE TRIGGER fail_batch BEFORE INSERT ON api_messages WHEN NEW.message_id = 'msg_fail'
       BEGIN SELECT RAISE(ABORT, 'boom'); END`
    )

    const failed = importHistory(db, { retentionDays: null, sources: [root], batchSize: 3 })
    expect(failed.filesFailed).toBe(1)
    // Only batch 1 (msg_1, msg_2 and the skipped line) counts; an assistant line yields two records.
    expect(failed.recordsParsed).toBeGreaterThan(0)
    expect(failed.recordsParsed).toBeLessThan(clean.recordsParsed)
    expect(failed.errorLineCount).toBe(0)
    expect(failed.errors).toEqual([])
    expect(failed.linesSkipped).toEqual({ 'unknown_type:brand-new-thing': 1 })
    expect(failed.apiMessagesUpserted).toBe(2)
    expect(count('api_messages')).toBe(2)
    const checkpoint = (
      db.prepare('SELECT bytes_read b FROM source_files WHERE path=?').get(sessionFile) as {
        b: number
      }
    ).b
    expect(checkpoint).toBe(Buffer.byteLength(lines.slice(0, 3).join('\n') + '\n'))

    // The failed batch is read again, once, and counted once.
    db.exec('DROP TRIGGER fail_batch')
    const retried = importHistory(db, { retentionDays: null, sources: [root], batchSize: 3 })
    expect(retried.filesFailed).toBe(0)
    expect(failed.recordsParsed + retried.recordsParsed).toBe(clean.recordsParsed)
    expect(retried.errorLineCount).toBe(1)
    expect(retried.linesSkipped).toEqual({})
    expect(retried.apiMessagesUpserted).toBe(2)
    expect(count('api_messages')).toBe(4)
  })

  it('records a file-level failure as error and continues with other files', () => {
    chmodSync(subFile, 0o000)
    try {
      const s = importHistory(db, { retentionDays: null, sources: [root] })
      expect(s.filesFailed).toBe(1)
      expect(s.filesImported).toBe(1)
      const r = db
        .prepare('SELECT status, last_error e FROM source_files WHERE path=?')
        .get(subFile) as {
        status: string
        e: string
      }
      expect(r.status).toBe('error')
      expect(r.e).toBeTruthy()
      expect(count('api_messages')).toBe(1)
    } finally {
      chmodSync(subFile, 0o644)
    }
    // The failed file is retried on the next run.
    const s2 = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s2.filesImported).toBe(1)
    expect(count('api_messages')).toBe(2)
  })

  it('keeps NULL as NULL and never overwrites a value with NULL', () => {
    const l1 = JSON.parse(assistantLine('msg_N', '2026-10-01T10:30:00.000Z'))
    l1.effort = 'high'
    const l2 = JSON.parse(assistantLine('msg_N', '2026-10-01T10:30:01.000Z'))
    writeFileSync(sessionFile, JSON.stringify(l1) + '\n' + JSON.stringify(l2) + '\n')
    rmSync(subFile)
    importHistory(db, { retentionDays: null, sources: [root] })
    const m = db.prepare("SELECT * FROM api_messages WHERE message_id='msg_N'").get() as Record<
      string,
      unknown
    >
    expect(m.effort).toBe('high')
    expect(m.occurred_at).toBe('2026-10-01T10:30:00.000Z')
    expect(m.thinking_tokens).toBeNull()
    expect(m.skill).toBeNull()
    const s = db.prepare('SELECT * FROM sessions').get() as Record<string, unknown>
    expect(s.measured_api_duration_ms).toBeNull()
  })

  it('stores NULL for absent usage/model, fills it from a later duplicate, never replaces a value with NULL', () => {
    const bare = (id: string, ts: string): Record<string, unknown> => {
      const l = JSON.parse(assistantLine(id, ts)) as { message: { usage: object; model?: string } }
      l.message.usage = {}
      delete l.message.model
      return l
    }
    const get = (id: string): Record<string, unknown> =>
      db.prepare('SELECT * FROM api_messages WHERE message_id=?').get(id) as Record<string, unknown>
    rmSync(subFile)
    // 1. bare record alone => NULL
    writeFileSync(sessionFile, JSON.stringify(bare('msg_F', '2026-10-01T10:30:00.000Z')) + '\n')
    importHistory(db, { retentionDays: null, sources: [root] })
    let m = get('msg_F')
    for (const k of [
      'input_tokens',
      'output_tokens',
      'cache_creation_tokens',
      'cache_read_tokens',
      'model'
    ])
      expect(m[k]).toBeNull()
    // 2. later duplicate with values fills NULLs
    const full = JSON.parse(assistantLine('msg_F', '2026-10-01T10:30:01.000Z'))
    full.message.usage.input_tokens = 7
    writeFileSync(
      sessionFile,
      JSON.stringify(bare('msg_F', '2026-10-01T10:30:00.000Z')) + '\n' + JSON.stringify(full) + '\n'
    )
    importHistory(db, { retentionDays: null, sources: [root] })
    m = get('msg_F')
    expect(m.input_tokens).toBe(7)
    expect(m.output_tokens).toBe(2)
    expect(m.model).toBe('claude-sonnet-5-5')
    // 3. a still-later bare duplicate never replaces values
    writeFileSync(
      sessionFile,
      JSON.stringify(bare('msg_F', '2026-10-01T10:30:00.000Z')) +
        '\n' +
        JSON.stringify(full) +
        '\n' +
        JSON.stringify(bare('msg_F', '2026-10-01T10:30:02.000Z')) +
        '\n'
    )
    importHistory(db, { retentionDays: null, sources: [root] })
    m = get('msg_F')
    expect(m.input_tokens).toBe(7)
    expect(m.model).toBe('claude-sonnet-5-5')
  })

  const userLine = (uuid: string, ts: string): string =>
    JSON.stringify({
      type: 'user',
      uuid,
      timestamp: ts,
      sessionId: SESSION,
      version: '2.1.308',
      origin: { kind: 'human' },
      message: { role: 'user', content: 'SECRET_P' }
    })
  const durLine = (uuid: string, parent: string, ts: string, ms: number, n: number): string =>
    JSON.stringify({
      type: 'system',
      subtype: 'turn_duration',
      uuid,
      parentUuid: parent,
      timestamp: ts,
      sessionId: SESSION,
      version: '2.1.308',
      durationMs: ms,
      messageCount: n
    })
  const T = (sec: string): string => `2026-10-01T11:00:${sec}.000Z`

  it('attaches each turn_duration to the right turn in a multi-prompt session', () => {
    writeFileSync(
      sessionFile,
      [
        userLine('p1', T('00')),
        assistantLine('m1', T('01')),
        durLine('d1', 'u-m1', T('05'), 1000, 3),
        userLine('p2', T('10')),
        assistantLine('m2', T('11')),
        durLine('d2', 'u-m2', T('15'), 2000, 4)
      ].join('\n') + '\n'
    )
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    const rows = db
      .prepare(
        "SELECT turn_id, duration_ms d, message_count n FROM turns WHERE turn_id IN ('p1','p2') ORDER BY turn_id"
      )
      .all()
    expect(rows).toEqual([
      { turn_id: 'p1', d: 1000, n: 3 },
      { turn_id: 'p2', d: 2000, n: 4 }
    ])
    expect(s.turnDurationsUnlinked).toBe(0)
    const before = dump()
    importHistory(db, { retentionDays: null, sources: [root] })
    expect(dump()).toBe(before)
  })

  it('counts a turn_duration before any prompt as unlinked without crashing', () => {
    writeFileSync(
      sessionFile,
      [durLine('d0', 'u-x', T('00'), 500, 2), userLine('p1', T('05'))].join('\n') + '\n'
    )
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s.turnDurationsUnlinked).toBe(1)
    const t = db
      .prepare("SELECT duration_ms d, message_count n FROM turns WHERE turn_id='p1'")
      .get()
    expect(t).toEqual({ d: null, n: null })
  })

  it('never modifies source files and stores no content', () => {
    const h1 = [sha(sessionFile), sha(subFile)]
    importHistory(db, { retentionDays: null, sources: [root] })
    importHistory(db, { retentionDays: null, sources: [root] })
    expect([sha(sessionFile), sha(subFile)]).toEqual(h1)
    const d = dump()
    const sentinels = new Set(readFileSync(sessionFile, 'utf8').match(/SECRET_[A-Z0-9_]+/g) ?? [])
    for (const x of readFileSync(subFile, 'utf8').match(/SECRET_[A-Z0-9_]+/g) ?? [])
      sentinels.add(x)
    expect(sentinels.size).toBeGreaterThan(5)
    for (const x of sentinels) expect(d).not.toContain(x)
  })

  describe('session summary facts', () => {
    const metaFile = (): string => subFile.replace('.jsonl', '.meta.json')
    const runs = () => db.prepare('SELECT * FROM subagent_runs').all()
    const run = () => importHistory(db, { retentionDays: null, sources: [root] })
    const prompt = (uuid: string, ts: string, gitBranch?: string): string =>
      JSON.stringify({
        type: 'user',
        uuid,
        timestamp: ts,
        sessionId: SESSION,
        gitBranch,
        origin: { kind: 'human' },
        message: { role: 'user', content: 'x' }
      })
    const compaction = (uuid: string, ts: string): string =>
      JSON.stringify({
        type: 'system',
        subtype: 'compact_boundary',
        uuid,
        timestamp: ts,
        sessionId: SESSION,
        content: 'SECRET_SUMMARY',
        compactMetadata: { trigger: 'manual', preTokens: 900, postTokens: 100 }
      })

    it('stores the run type and starting call, never the description', () => {
      writeFileSync(
        metaFile(),
        '{"agentType":"Explore","toolUseId":"toolu_9","description":"SECRET_DESCRIPTION"}'
      )
      run()
      expect(runs()).toEqual([
        {
          agent_id: 'agent-xyz',
          session_id: SESSION,
          agent_type: 'Explore',
          tool_use_id: 'toolu_9'
        }
      ])
      expect(dump()).not.toContain('SECRET_DESCRIPTION')
      expect(db.prepare("SELECT COUNT(*) n FROM source_files WHERE kind = 'meta'").get()).toEqual({
        n: 0
      })
    })

    it('a missing or broken meta file gives NULLs, and a later one fills them', () => {
      rmSync(metaFile())
      expect(run().filesFailed).toBe(0)
      expect(runs()).toMatchObject([{ agent_type: null, tool_use_id: null }])
      writeFileSync(metaFile(), '{bad')
      run()
      expect(runs()).toMatchObject([{ agent_type: null, tool_use_id: null }])
      writeFileSync(metaFile(), '{"agentType":"Explore","toolUseId":"toolu_9"}')
      expect(run().filesSkipped).toBe(2)
      expect(runs()).toMatchObject([{ agent_type: 'Explore', tool_use_id: 'toolu_9' }])
    })

    it('stores the Skill call name and the branch of each turn', () => {
      const skill = JSON.parse(assistantLine('msg_K', '2026-10-01T11:00:01.000Z'))
      skill.message.content = [
        {
          type: 'tool_use',
          id: 'toolu_k',
          name: 'Skill',
          input: { skill: 'testing', args: 'SECRET_ARGS' }
        }
      ]
      appendFileSync(
        sessionFile,
        [prompt('p1', '2026-10-01T11:00:00.000Z', 'feat'), JSON.stringify(skill), ''].join('\n')
      )
      run()
      expect(
        db.prepare("SELECT skill_name FROM tool_events WHERE tool_use_id = 'toolu_k'").get()
      ).toEqual({ skill_name: 'testing' })
      expect(db.prepare("SELECT git_branch FROM turns WHERE turn_id = 'p1'").get()).toEqual({
        git_branch: 'feat'
      })
      expect(dump()).not.toContain('SECRET_ARGS')
    })

    it('links a compaction to its turn across runs, and a re-read changes nothing', () => {
      appendFileSync(sessionFile, prompt('p1', '2026-10-01T11:00:00.000Z') + '\n')
      run()
      appendFileSync(
        sessionFile,
        [
          compaction('c1', '2026-10-01T11:00:05.000Z'),
          prompt('p2', '2026-10-01T12:00:00.000Z'),
          ''
        ].join('\n')
      )
      run()
      const rows = db.prepare('SELECT * FROM compactions').all()
      expect(rows).toEqual([
        {
          compaction_id: 'c1',
          session_id: SESSION,
          agent_id: null,
          turn_id: 'p1',
          occurred_at: '2026-10-01T11:00:05.000Z',
          trigger: 'manual',
          pre_tokens: 900,
          post_tokens: 100
        }
      ])
      db.prepare('UPDATE source_files SET bytes_read = 0, size_bytes = 0, mtime_ms = 0').run()
      run()
      expect(db.prepare('SELECT * FROM compactions').all()).toEqual(rows)
      expect(dump()).not.toContain('SECRET_SUMMARY')
    })

    it('deleting the session removes its runs and compactions', () => {
      appendFileSync(sessionFile, compaction('c1', '2026-10-01T11:00:05.000Z') + '\n')
      run()
      expect([count('subagent_runs'), count('compactions')]).toEqual([1, 1])
      db.prepare('DELETE FROM sessions').run()
      expect([count('subagent_runs'), count('compactions')]).toEqual([0, 0])
      run()
      expect([count('subagent_runs'), count('compactions')]).toEqual([0, 0])
    })
  })

  it('re-reads from 0 when a file shrank', () => {
    importHistory(db, { retentionDays: null, sources: [root] })
    const lines = readFileSync(sessionFile, 'utf8').split('\n')
    writeFileSync(sessionFile, lines.slice(0, 5).join('\n') + '\n')
    utimesSync(sessionFile, new Date(Date.now() - 3600_000), new Date(Date.now() - 3600_000))
    const s = importHistory(db, { retentionDays: null, sources: [root] })
    expect(s.filesImported).toBe(1)
    const r = db
      .prepare('SELECT bytes_read b, size_bytes z FROM source_files WHERE path=?')
      .get(sessionFile) as { b: number; z: number }
    expect(r.b).toBe(r.z)
  })

  describe('source_files.session_id and vanished files', () => {
    const fileRow = (p: string) =>
      db.prepare('SELECT session_id s, kind k FROM source_files WHERE path=?').get(p) as {
        s: string | null
        k: string
      }

    it('writes session_id for main and subagent files', () => {
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(fileRow(sessionFile)).toEqual({ s: SESSION, k: 'session' })
      expect(fileRow(subFile)).toEqual({ s: SESSION, k: 'subagent' })
    })

    it('deleting a source_files row never deletes the session (L7)', () => {
      importHistory(db, { retentionDays: null, sources: [root] })
      const before = counts()
      db.prepare('DELETE FROM source_files').run()
      expect(count('source_files')).toBe(0)
      expect({ ...counts(), f: 0 }).toEqual({ ...before, f: 0 })
    })

    it('resolves a session through a subagent row when the main file row is gone', () => {
      importHistory(db, { retentionDays: null, sources: [root] })
      db.prepare('DELETE FROM source_files WHERE path=?').run(sessionFile)
      const rows = db.prepare('SELECT path FROM source_files WHERE session_id=?').all(SESSION) as {
        path: string
      }[]
      expect(rows.map((r) => r.path)).toEqual([subFile])
      expect(count('sessions')).toBe(1)
    })

    it('keeps rows and data of a file that vanished from disk', () => {
      importHistory(db, { retentionDays: null, sources: [root] })
      const before = counts()
      rmSync(subFile)
      const s = importHistory(db, { retentionDays: null, sources: [root] })
      expect(s.filesFailed).toBe(0)
      expect(counts()).toEqual(before)
      expect(fileRow(subFile)).toEqual({ s: SESSION, k: 'subagent' })
      const st = db.prepare('SELECT status FROM source_files WHERE path=?').get(subFile) as {
        status: string
      }
      expect(st.status).toBe('ok')
    })

    it('leaves ended_at NULL for a session with only a cost-state line', () => {
      const proj = join(root, '-home-test-project')
      writeFileSync(
        join(proj, 'sess-cost.jsonl'),
        JSON.stringify({
          type: 'cost-state',
          sessionId: 'sess-cost',
          totalCostUSD: 1,
          modelUsage: {}
        }) + '\n'
      )
      importHistory(db, { retentionDays: null, sources: [root] })
      const r = db.prepare("SELECT ended_at e FROM sessions WHERE session_id='sess-cost'").get() as
        { e: string | null } | undefined
      expect(r).toBeDefined()
      expect(r!.e).toBeNull()
    })
  })

  describe('multiple sources', () => {
    it('stores a session present in two roots once', () => {
      const root2 = join(dir, 'projects2')
      const proj2 = join(root2, '-home-test-project')
      mkdirSync(proj2, { recursive: true })
      copyFileSync(sessionFile, join(proj2, `${SESSION}.jsonl`))
      const s = importHistory(db, { retentionDays: null, sources: [root, root2, root] })
      expect(s.filesSeen).toBe(3) // same path in root listed twice counts once
      expect(count('sessions')).toBe(1)
      expect(
        db.prepare("SELECT COUNT(*) n FROM api_messages WHERE message_id='msg_A'").get()
      ).toEqual({ n: 1 })
    })

    it('skips a missing root with a code and still imports the other', () => {
      const skipped: { index: number; code: string }[] = []
      const s = importHistory(db, {
        retentionDays: null,
        sources: [join(dir, 'gone'), root],
        onSourceSkipped: (i) => skipped.push(i)
      })
      expect(skipped).toEqual([{ index: 0, code: 'enoent' }])
      expect(s.filesImported).toBe(2)
      expect(s.filesFailed).toBe(0)
      expect(count('sessions')).toBe(1)
    })

    it('keeps source_files rows and data for files that vanished', () => {
      importHistory(db, { retentionDays: null, sources: [root] })
      const before = counts()
      rmSync(subFile)
      rmSync(sessionFile)
      const s = importHistory(db, { retentionDays: null, sources: [root] })
      expect(s.filesSeen).toBe(0)
      expect(counts()).toEqual(before)
    })
  })
})

describe('retention cutoff during import', () => {
  const oldTime = new Date('2026-10-01T10:00:00Z')

  it('skips an old-mtime file: no source_files row, counted as excluded', () => {
    utimesSync(sessionFile, oldTime, oldTime)
    utimesSync(subFile, oldTime, oldTime)
    const s = importHistory(db, { sources: [root], retentionDays: 30 })
    expect(s.filesExcluded).toBe(2)
    expect(s.filesImported).toBe(0)
    expect(counts()).toEqual({ s: 0, m: 0, t: 0, u: 0, f: 0 })
  })

  it('imports a touched-but-old file then deletes its session and file rows', () => {
    // fresh mtime, but the content is from 2026-10-01
    const s = importHistory(db, { sources: [root], retentionDays: 30 })
    expect(s.filesExcluded).toBe(0)
    expect(s.filesImported).toBe(2)
    expect(counts()).toEqual({ s: 0, m: 0, t: 0, u: 0, f: 0 })
  })

  it('lengthening re-imports only files still on disk; vanished data is never re-read', () => {
    utimesSync(sessionFile, oldTime, oldTime)
    utimesSync(subFile, oldTime, oldTime)
    importHistory(db, { sources: [root], retentionDays: 30 })
    importHistory(db, { sources: [root], retentionDays: null })
    expect(count('sessions')).toBe(1)
    expect(count('source_files')).toBe(2)
    // Claude removes the files: stored data stays, nothing is re-read or marked failed.
    rmSync(sessionFile)
    rmSync(subFile)
    const before = dump()
    const s = importHistory(db, { sources: [root], retentionDays: null })
    expect(s.filesSeen).toBe(0)
    expect(s.filesFailed).toBe(0)
    expect(dump()).toBe(before)
    expect(count('sessions')).toBe(1)
  })

  it('Forever or a longer period leaves everything', () => {
    importHistory(db, { sources: [root], retentionDays: 3650 })
    expect(count('sessions')).toBe(1)
    expect(count('source_files')).toBe(2)
  })

  describe('streaming duplicates and cost reset', () => {
    const TS = '2026-10-01T11:00:00.000Z'
    const out = (id: string): number =>
      (
        db.prepare('SELECT output_tokens o FROM api_messages WHERE message_id=?').get(id) as {
          o: number
        }
      ).o

    it('keeps the larger output_tokens: partial then full, in one file', () => {
      appendFileSync(
        sessionFile,
        assistantLine('msg_S', TS, 5) + '\n' + assistantLine('msg_S', TS, 500) + '\n'
      )
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(out('msg_S')).toBe(500)
    })

    it('keeps the larger output_tokens: full then partial, in one file', () => {
      appendFileSync(
        sessionFile,
        assistantLine('msg_S', TS, 500) + '\n' + assistantLine('msg_S', TS, 5) + '\n'
      )
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(out('msg_S')).toBe(500)
    })

    it('keeps the larger output_tokens across two import runs, either order', () => {
      appendFileSync(sessionFile, assistantLine('msg_S', TS, 5) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      appendFileSync(sessionFile, assistantLine('msg_S', TS, 500) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(out('msg_S')).toBe(500)

      appendFileSync(sessionFile, assistantLine('msg_T', TS, 500) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      appendFileSync(sessionFile, assistantLine('msg_T', TS, 5) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(out('msg_T')).toBe(500)
    })

    it('resets cost_status only when a token value changes', () => {
      appendFileSync(sessionFile, assistantLine('msg_S', TS, 5) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      const seed = (): void => {
        db.prepare(
          "UPDATE api_messages SET cost_status='priced', derived_cost_micro_usd=42 WHERE message_id='msg_S'"
        ).run()
      }
      const state = (): unknown =>
        db
          .prepare(
            'SELECT cost_status s, derived_cost_micro_usd c FROM api_messages WHERE message_id=?'
          )
          .get('msg_S')

      seed()
      appendFileSync(sessionFile, assistantLine('msg_S', TS, 5) + '\n') // identical
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(state()).toEqual({ s: 'priced', c: 42 })

      appendFileSync(sessionFile, assistantLine('msg_S', TS, 500) + '\n') // raised
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(state()).toEqual({ s: null, c: null })

      seed()
      appendFileSync(sessionFile, assistantLine('msg_S', TS, 3) + '\n') // lower, no change
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(state()).toEqual({ s: 'priced', c: 42 })
    })

    it('resets cost_status when a duplicate first fills speed, inference_geo or model', () => {
      const withUsage = (id: string, extra: object, model: string | null = 'claude-sonnet-5-5') => {
        const rec = JSON.parse(assistantLine(id, TS, 5))
        rec.message.model = model
        Object.assign(rec.message.usage, extra)
        return JSON.stringify(rec)
      }
      const state = (id: string): unknown =>
        db
          .prepare(
            'SELECT cost_status s, derived_cost_micro_usd c, speed, inference_geo g, model FROM api_messages WHERE message_id=?'
          )
          .get(id)
      const seed = (id: string): void => {
        db.prepare(
          "UPDATE api_messages SET cost_status='priced', derived_cost_micro_usd=42 WHERE message_id=?"
        ).run(id)
      }
      for (const id of ['msg_F', 'msg_G', 'msg_M'])
        appendFileSync(sessionFile, withUsage(id, {}, id === 'msg_M' ? null : undefined) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      for (const id of ['msg_F', 'msg_G', 'msg_M']) seed(id)

      appendFileSync(sessionFile, withUsage('msg_F', { speed: 'fast' }) + '\n')
      appendFileSync(sessionFile, withUsage('msg_G', { inference_geo: 'eu' }) + '\n')
      appendFileSync(sessionFile, withUsage('msg_M', {}) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(state('msg_F')).toMatchObject({ s: null, c: null, speed: 'fast' })
      expect(state('msg_G')).toMatchObject({ s: null, c: null, g: 'eu' })
      expect(state('msg_M')).toMatchObject({ s: null, c: null, model: 'claude-sonnet-5-5' })

      // A value already set is kept (COALESCE) and does not reset the cost again.
      seed('msg_F')
      appendFileSync(sessionFile, withUsage('msg_F', { speed: 'standard' }) + '\n')
      importHistory(db, { retentionDays: null, sources: [root] })
      expect(state('msg_F')).toMatchObject({ s: 'priced', c: 42, speed: 'fast' })
    })
  })
})
