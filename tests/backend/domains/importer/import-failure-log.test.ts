import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { importHistory } from '../../../../src/main/domains/importer/import'
import { logLinesSkipped, logUntestedVersion } from '../../../../src/main/domains/importer/skip-log'
import { createLogger, redactFileErrorMessage } from '../../../../src/main/logging/logger'
import { openStore } from '../../../../src/main/store/connection'

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'faillog-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const recs = (f: string): Record<string, unknown>[] =>
  readFileSync(f, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>)

describe('redactFileErrorMessage', () => {
  it.each([
    ["ENOENT: no such file or directory, open '/Users/bob/secret dir/a.jsonl'"],
    ['EACCES: permission denied, open "C:\\Users\\bob\\a.jsonl"'],
    ['failed at /Users/bob/my secret/file.jsonl line 12 column 40'],
    ['Unexpected token m in JSON at position 5123456'],
    ['Unexpected token \'m\', "my secret password" is not valid JSON'],
    ['bad `my secret` and D:\\x\\y']
  ])('removes paths, quotes and numbers: %s', (raw) => {
    const out = redactFileErrorMessage(raw)
    expect(out).not.toMatch(/[\\/]/)
    expect(out).not.toMatch(/["'`]/)
    expect(out).not.toMatch(/(?<![A-Za-z0-9])[A-Za-z]:/)
    expect(out).not.toMatch(/secret|password|bob|\d{3,}/)
    expect(out).not.toMatch(/(line|column|position) \d/)
  })
  it('truncates to 200 chars', () => {
    expect(redactFileErrorMessage('x'.repeat(500))).toHaveLength(200)
  })
})

describe('import failure logging', () => {
  it('logs code and redacted message; last_error keeps the real path', () => {
    const root = join(dir, 'projects')
    mkdirSync(join(root, '-p'), { recursive: true })
    const bad = join(root, '-p', 'bad.jsonl')
    writeFileSync(bad, '{"text":"my secret password"\n')
    chmodSync(bad, 0o000) // unreadable: a real per-file failure with code EACCES
    const logFile = join(dir, 'app.log')
    const logger = createLogger({ level: 'debug', filePath: logFile })
    const db = openStore(join(dir, 'app.db'))
    try {
      const s = importHistory(db, {
        retentionDays: null,
        sources: [root],
        onFileFailed: (i) => logger.fileFailed(i)
      })
      expect(s.filesFailed).toBe(1)
      const row = db.prepare('SELECT last_error FROM source_files').get() as { last_error: string }
      expect(row.last_error).toContain(bad)
    } finally {
      db.close()
      chmodSync(bad, 0o644)
    }
    // Synthetic JSON.parse failure whose message embeds message-like file text.
    logger.fileFailed({
      index: 4,
      message: `Unexpected token 'm', "my secret password" is not valid JSON`
    })
    const fails = recs(logFile).filter((r) => r.event === 'import.file_failed')
    expect(fails).toHaveLength(2)
    expect(fails[0]).toMatchObject({ file_index: 0, err_code: 'EACCES' })
    expect(String(fails[0].err_message)).toContain('EACCES')
    for (const r of fails) {
      expect(String(r.err_message)).not.toMatch(
        /[\\/]|(?<![A-Za-z0-9])[A-Za-z]:|["'`]|secret|password/
      )
    }
    expect(readFileSync(logFile, 'utf8')).not.toContain('my secret')
  })
})

describe('import.lines_skipped', () => {
  it('logs counts per reason code only, once, and nothing when zero', () => {
    const logFile = join(dir, 'skip.log')
    const log = createLogger({ level: 'debug', filePath: logFile }).child('import')
    logLinesSkipped(log, {})
    logLinesSkipped(log, {
      turn_missing_timestamp: 2,
      'unknown_type:brand-new-thing': 1,
      'unknown_type:/Users/bob/x': 4
    })
    const r = recs(logFile)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({
      event: 'import.lines_skipped',
      total: 7,
      skipped_turn_missing_timestamp: 2,
      skipped_unknown_type: 5
    })
    expect(JSON.stringify(r[0])).not.toMatch(/brand|bob|\//)
    for (const [k, v] of Object.entries(r[0])) {
      if (k.startsWith('skipped_') || k === 'total') expect(typeof v).toBe('number')
    }
  })
})

describe('import.untested_version', () => {
  it('logs a file count only, once, and nothing when zero', () => {
    const logFile = join(dir, 'untested.log')
    const log = createLogger({ level: 'debug', filePath: logFile }).child('import')
    logUntestedVersion(log, 0)
    logUntestedVersion(log, 3)
    const r = recs(logFile)
    expect(r).toHaveLength(1)
    expect(r[0]).toMatchObject({ event: 'import.untested_version', files: 3 })
    expect(typeof r[0].files).toBe('number')
  })
})
