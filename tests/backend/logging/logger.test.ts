import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createLogger,
  getLogDir,
  redactMessage,
  resolveLogLevel
} from '../../../src/main/logging/logger'
import { code, type LogFields } from '../../../src/shared/log-types'

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'logger-'))
  file = join(dir, 'logs', 'app.log')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const lines = (f = file): Record<string, unknown>[] =>
  readFileSync(f, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>)

const fixed = (): Date => new Date('2026-01-02T03:04:05.000Z')

describe('logger', () => {
  it('writes JSON lines with the expected shape (creating the directory)', () => {
    const log = createLogger({ filePath: file, level: 'debug', now: fixed })
    log.info('import', 'import.start', { files: 3, ok: true, none: null, mode: code('full') })
    expect(lines()[0]).toEqual({
      t: '2026-01-02T03:04:05.000Z',
      level: 'info',
      area: 'import',
      event: 'import.start',
      files: 3,
      ok: true,
      none: null,
      mode: 'full'
    })
  })

  it('filters by level', () => {
    const log = createLogger({ filePath: file, level: 'warn' })
    log.debug('main', 'a.debug')
    log.info('main', 'a.info')
    log.warn('main', 'a.warn')
    log.error('main', 'a.error')
    expect(lines().map((l) => l.event)).toEqual(['a.warn', 'a.error'])
  })

  it('replaces an invalid event code and warns', () => {
    const log = createLogger({ filePath: file, level: 'info' })
    log.info('main', 'has spaces /Users/bob')
    const out = lines()
    expect(out[0].event).toBe('invalid_event')
    expect(out[1]).toMatchObject({ level: 'warn', event: 'log.invalid_event' })
    expect(readFileSync(file, 'utf8')).not.toContain('bob')
  })

  it('drops free-text fields at runtime and counts them', () => {
    const log = createLogger({ filePath: file, level: 'info' })
    const bad = {
      secret: 'my prompt text here' as never,
      path: '/Users/bob/x' as never,
      obj: { a: 1 } as never,
      nan: NaN,
      good: 5
    } as LogFields
    log.info('ipc', 'ipc.call', bad)
    const out = lines()
    expect(out[0]).toMatchObject({ event: 'ipc.call', good: 5 })
    expect(out[0]).not.toHaveProperty('secret')
    expect(out[0]).not.toHaveProperty('nan')
    expect(out[1]).toMatchObject({ level: 'warn', event: 'log.field_dropped', count: 4 })
    expect(readFileSync(file, 'utf8')).not.toContain('bob')
  })

  it('code() rejects free text', () => {
    expect(() => code('hello world')).toThrow()
    expect(() => code('')).toThrow()
  })

  it('redacts paths and long strings in errors', () => {
    const log = createLogger({ filePath: file, level: 'info' })
    const err = Object.assign(
      new Error(
        `ENOENT open '/Users/bob/secret/file.jsonl' and C:\\Users\\bob\\x.txt and /home/al/y "${'q'.repeat(50)}"`
      ),
      { code: 'ENOENT' }
    )
    log.error('import', 'import.fail', err, { n: 1 })
    const raw = readFileSync(file, 'utf8')
    expect(raw).not.toMatch(/bob|\/home\/al|secret/)
    const rec = lines()[0]
    expect(rec).toMatchObject({ level: 'error', err_name: 'Error', err_code: 'ENOENT', n: 1 })
    expect(String(rec.err_message)).toContain('<path>')
    expect(String(rec.err_message)).toContain('<str>')
  })

  it('never logs messages of errors without a safe code (JSON.parse snippet)', () => {
    const log = createLogger({ filePath: file, level: 'info' })
    let err: unknown
    try {
      JSON.parse('hello world this')
    } catch (e) {
      err = e
    }
    log.error('import', 'import.fail', err)
    log.error('import', 'import.fail', new TypeError('secret text here'))
    log.error('import', 'import.fail', 'plain secret')
    const raw = readFileSync(file, 'utf8')
    expect(raw).not.toMatch(/hello|world|secret/)
    const rec = lines()[0]
    expect(rec).toMatchObject({ err_name: 'SyntaxError' })
    expect(rec).not.toHaveProperty('err_message')
  })

  it('fully redacts paths containing spaces', () => {
    expect(redactMessage("open '/Users/bob smith/My Docs/a b.jsonl' failed")).not.toMatch(
      /bob|smith|Docs|jsonl/
    )
    const out = redactMessage('cannot read /Users/bob smith/My Docs/a b.jsonl')
    expect(out).not.toMatch(/bob|smith|Docs|jsonl/)
    expect(redactMessage("C:\\Users\\bob smith\\x y.txt'")).not.toMatch(/bob|smith|x y/)
  })

  it('allows and redacts the message of SQLITE errors', () => {
    const log = createLogger({ filePath: file, level: 'info' })
    const err = Object.assign(new Error('unable to open /Users/bob smith/db file.db'), {
      code: 'SQLITE_CANTOPEN'
    })
    log.error('store', 'store.fail', err)
    const raw = readFileSync(file, 'utf8')
    expect(raw).not.toMatch(/bob|smith|db file/)
    expect(lines()[0]).toMatchObject({ err_code: 'SQLITE_CANTOPEN' })
    expect(String(lines()[0].err_message)).toContain('unable to open <path>')
  })

  it('truncates messages to 200 chars and keeps only function names from stack', () => {
    expect(redactMessage('x'.repeat(500))).toHaveLength(200)
    const log = createLogger({ filePath: file, level: 'info' })
    function boom(): Error {
      return new Error('bad')
    }
    log.error('main', 'main.fail', boom())
    const rec = lines()[0]
    expect(String(rec.err_frames ?? '')).not.toMatch(/\/|\\/)
    expect(String(rec.err_frames ?? '').split('>').length).toBeLessThanOrEqual(3)
  })

  it('handles non-Error values', () => {
    const log = createLogger({ filePath: file, level: 'info' })
    log.error('main', 'main.fail', '/Users/bob/x')
    expect(readFileSync(file, 'utf8')).not.toContain('bob')
  })

  it('rotates, keeps maxFiles, and deletes the oldest', () => {
    const log = createLogger({ filePath: file, level: 'info', maxBytes: 200, maxFiles: 3 })
    for (let i = 0; i < 40; i++) log.info('main', 'tick', { i })
    const names = readdirSync(join(dir, 'logs')).sort()
    expect(names).toEqual(['app.1.log', 'app.2.log', 'app.log'])
    for (const n of names) for (const l of lines(join(dir, 'logs', n))) expect(l.event).toBe('tick')
    // newest data is in app.log, and oldest entries are gone
    const all = names.flatMap((n) => lines(join(dir, 'logs', n)).map((l) => l.i as number))
    expect(Math.max(...all)).toBe(39)
    expect(Math.min(...all)).toBeGreaterThan(0)
  })

  it('never throws when the path is unwritable, falls back to console once', () => {
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'x')
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      const log = createLogger({ filePath: join(blocker, 'sub', 'app.log'), level: 'info' })
      expect(() => {
        log.info('main', 'a')
        log.info('main', 'b')
        log.error('main', 'c', new Error('x'))
        log.flush()
        log.close()
      }).not.toThrow()
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('two instances appending to one file produce only valid JSON lines', () => {
    const a = createLogger({ filePath: file, level: 'info' })
    const b = createLogger({ filePath: file, level: 'info' })
    for (let i = 0; i < 100; i++) {
      a.info('main', 'from.a', { i })
      b.info('worker', 'from.b', { i })
    }
    const out = lines()
    expect(out).toHaveLength(200)
    expect(out.filter((l) => l.area === 'worker')).toHaveLength(100)
  })

  it('two instances with rotation do not throw', () => {
    const a = createLogger({ filePath: file, level: 'info', maxBytes: 300, maxFiles: 2 })
    const b = createLogger({ filePath: file, level: 'info', maxBytes: 300, maxFiles: 2 })
    expect(() => {
      for (let i = 0; i < 60; i++) {
        a.info('main', 'a', { i })
        b.info('worker', 'b', { i })
      }
    }).not.toThrow()
  })

  it('child(area) fixes the area', () => {
    const log = createLogger({ filePath: file, level: 'debug' })
    const c = log.child('store')
    c.debug('db.open')
    c.error('db.fail', new Error('x'))
    expect(lines().map((l) => l.area)).toEqual(['store', 'store'])
  })

  it('console sink prints the line', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      createLogger({ console: true, level: 'info' }).info('main', 'hello')
      expect(JSON.parse(String(spy.mock.calls[0][0]))).toMatchObject({ event: 'hello' })
    } finally {
      spy.mockRestore()
    }
  })

  it('ignores calls after close', () => {
    const log = createLogger({ filePath: file, level: 'info' })
    log.close()
    log.info('main', 'late')
    expect(() => readFileSync(file)).toThrow()
  })
})

describe('helpers', () => {
  it('resolveLogLevel', () => {
    expect(resolveLogLevel({ COGNIVO_LOG_LEVEL: 'debug' }, true)).toBe('debug')
    expect(resolveLogLevel({ COGNIVO_LOG_LEVEL: 'info' }, false)).toBe('info')
    expect(resolveLogLevel({ COGNIVO_LOG_LEVEL: 'bogus' }, true)).toBe('info')
    expect(resolveLogLevel({}, true)).toBe('info')
    expect(resolveLogLevel({}, false)).toBe('debug')
  })
  it('getLogDir', () => {
    expect(getLogDir('/ud')).toBe(join('/ud', 'logs'))
  })
})
