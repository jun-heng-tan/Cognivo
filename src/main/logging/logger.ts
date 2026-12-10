import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { dirname, join, parse } from 'node:path'
import {
  CODE_PATTERN,
  LOG_LEVELS,
  isCode,
  type LogArea,
  type LogFields,
  type LogLevel
} from '../../shared/log-types'

/**
 * Pure logger: no electron import, so it runs in main, in worker_threads and in plain Node tests.
 * Privacy: only numbers, booleans, null and short code strings are ever written (runtime-enforced).
 * Writes use one appendFileSync per whole line: O_APPEND keeps lines from interleaving across
 * the main thread and workers, and it avoids holding a file handle that rotation would invalidate.
 */

export interface LoggerOptions {
  console?: boolean
  filePath?: string
  level: LogLevel
  maxBytes?: number
  maxFiles?: number
  now?: () => Date
}

export interface Logger {
  error: (area: LogArea, event: string, err?: unknown, fields?: LogFields) => void
  warn: (area: LogArea, event: string, fields?: LogFields) => void
  info: (area: LogArea, event: string, fields?: LogFields) => void
  debug: (area: LogArea, event: string, fields?: LogFields) => void
  child: (area: LogArea) => ScopedLogger
  /** Narrow exception to "codes only": logs import.file_failed with a strictly redacted err_message. */
  fileFailed: (info: { index: number; code?: string; message: string }) => void
  flush: () => void
  close: () => void
}

export interface ScopedLogger {
  error: (event: string, err?: unknown, fields?: LogFields) => void
  warn: (event: string, fields?: LogFields) => void
  info: (event: string, fields?: LogFields) => void
  debug: (event: string, fields?: LogFields) => void
}

export function getLogDir(userDataPath: string): string {
  return join(userDataPath, 'logs')
}

export function resolveLogLevel(
  env: Record<string, string | undefined>,
  isPackaged: boolean
): LogLevel {
  const v = env.COGNIVO_LOG_LEVEL
  if (v === 'debug' || v === 'info' || v === 'warn' || v === 'error') return v
  return isPackaged ? 'info' : 'debug'
}

const MAX_MESSAGE = 200

/** Remove absolute paths and long quoted strings, then truncate. */
export function redactMessage(raw: string): string {
  let s = raw
  s = s.replace(/(["'`])(?:(?!\1).){21,}\1/g, '<str>')
  // Paths may contain spaces, so consume up to a quote or end of line (over-redaction is fine).
  s = s.replace(/[A-Za-z]:\\[^"'`<>|\r\n]*/g, '<path>')
  s = s.replace(/\\\\[^"'`<>|\r\n]+/g, '<path>')
  s = s.replace(/(^|[\s"'`(=:])\/[^"'`<>|\r\n]*/g, (m, pre: string) =>
    m.length > pre.length + 1 ? `${pre}<path>` : m
  )
  return s.length > MAX_MESSAGE ? s.slice(0, MAX_MESSAGE) : s
}

/**
 * Stricter redactor for import.file_failed only. Parse errors can quote file content, so ALL quoted
 * text, every path or drive letter, bare tokens after "Unexpected token", positions, line/column
 * numbers and long digit runs are removed before truncation. Over-redaction is intended.
 */
export function redactFileErrorMessage(raw: string): string {
  let s = raw
  s = s.replace(/(["'`])[\s\S]*?\1/g, '<q>') // balanced quotes (any length)
  s = s.replace(/["'`][\s\S]*$/, '<q>') // unbalanced quote: drop the rest
  s = s.replace(/\b(Unexpected (?:token|identifier|character|number|string))\s+\S+/gi, '$1 <tok>')
  s = s.replace(/(?:(?<![A-Za-z0-9])[A-Za-z]:[\\/]|\\\\|~?\.{0,2}\/)[^\r\n]*/g, '<path>')
  s = s.replace(/\S*[\\/]\S*/g, '<path>')
  s = s.replace(/(?<![A-Za-z0-9])[A-Za-z]:/g, '<drive>')
  s = s.replace(/\b(position|line|column|col|offset|char)\s*:?\s*\d+/gi, '$1 <n>')
  s = s.replace(/\d{3,}/g, '<n>')
  s = s.replace(/[\\/]/g, '')
  return s.length > MAX_MESSAGE ? s.slice(0, MAX_MESSAGE) : s
}

/** Function names of the top 3 frames only; file paths are never kept. */
function stackFrames(stack: string): string[] {
  const out: string[] = []
  for (const line of stack.split('\n').slice(1)) {
    const m = /^\s*at\s+(?:async\s+)?([^\s(]+)\s+\(/.exec(line)
    if (m && /^[A-Za-z0-9_$.<>[\]]+$/.test(m[1])) out.push(m[1].slice(0, 64))
    if (out.length >= 3) break
  }
  return out
}

function errorFields(err: unknown): Record<string, unknown> {
  if (err === undefined || err === null) return {}
  if (!(err instanceof Error)) return { err_name: 'NonError' }
  const out: Record<string, unknown> = { err_name: isCode(err.name) ? err.name : 'Error' }
  // Messages of generic errors (e.g. JSON.parse) can embed input text, so a message is only
  // logged for system errors that carry a safe string code (ENOENT, SQLITE_*), and redacted.
  const c = (err as { code?: unknown }).code
  if (typeof c === 'string' && CODE_PATTERN.test(c)) {
    out.err_code = c
    out.err_message = redactMessage(err.message)
  }
  if (err.stack) {
    const frames = stackFrames(err.stack)
    if (frames.length) out.err_frames = frames.join('>')
  }
  return out
}

export function createLogger(opts: LoggerOptions): Logger {
  const maxBytes = opts.maxBytes ?? 1_000_000
  const maxFiles = Math.max(1, opts.maxFiles ?? 5)
  const now = opts.now ?? (() => new Date())
  const threshold = LOG_LEVELS.indexOf(opts.level)
  let fileBroken = false
  let fallbackWarned = false
  let closed = false

  const rotatedPath = (n: number): string => {
    const p = parse(opts.filePath as string)
    return join(p.dir, `${p.name}.${n}${p.ext}`)
  }

  const rotate = (): void => {
    const file = opts.filePath as string
    // Another writer may have rotated already; every step tolerates ENOENT and races.
    try {
      rmSync(rotatedPath(maxFiles - 1), { force: true })
    } catch {
      /* ignore */
    }
    for (let n = maxFiles - 2; n >= 1; n--) {
      try {
        if (existsSync(rotatedPath(n))) renameSync(rotatedPath(n), rotatedPath(n + 1))
      } catch {
        /* ignore */
      }
    }
    try {
      if (maxFiles > 1) renameSync(file, rotatedPath(1))
      else rmSync(file, { force: true })
    } catch {
      /* ignore */
    }
  }

  const writeConsole = (line: string): void => {
    console.log(line)
  }

  const writeFile = (line: string): void => {
    const file = opts.filePath as string
    const data = line + '\n'
    try {
      let size = 0
      try {
        size = statSync(file).size
      } catch {
        /* missing file */
      }
      if (size > 0 && size + Buffer.byteLength(data) > maxBytes) rotate()
      try {
        appendFileSync(file, data)
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e
        mkdirSync(dirname(file), { recursive: true })
        appendFileSync(file, data)
      }
    } catch {
      fileBroken = true
      if (!fallbackWarned) {
        fallbackWarned = true
        writeConsole(
          JSON.stringify({
            t: now().toISOString(),
            level: 'warn',
            area: 'main',
            event: 'log.file_unwritable'
          })
        )
      }
    }
  }

  const emit = (
    level: LogLevel,
    area: LogArea,
    event: string,
    fields?: LogFields,
    extra?: Record<string, unknown>
  ): void => {
    if (closed || LOG_LEVELS.indexOf(level) > threshold) return
    let ev = event
    let invalidEvent = false
    if (!isCode(ev)) {
      ev = 'invalid_event'
      invalidEvent = true
    }
    const rec: Record<string, unknown> = { t: now().toISOString(), level, area, event: ev }
    let dropped = 0
    for (const [k, v] of Object.entries(fields ?? {})) {
      const keyOk = CODE_PATTERN.test(k) && !(k in rec)
      const valOk =
        v === null ||
        typeof v === 'boolean' ||
        (typeof v === 'number' && Number.isFinite(v)) ||
        isCode(v)
      if (keyOk && valOk) rec[k] = v
      else dropped++
    }
    if (extra) Object.assign(rec, extra)
    const line = JSON.stringify(rec)
    if (opts.console) writeConsole(line)
    if (opts.filePath && !fileBroken) writeFile(line)
    if (invalidEvent) emit('warn', area, 'log.invalid_event')
    if (dropped > 0) emit('warn', area, 'log.field_dropped', { count: dropped })
  }

  const logger: Logger = {
    error: (area, event, err, fields) => emit('error', area, event, fields, errorFields(err)),
    warn: (area, event, fields) => emit('warn', area, event, fields),
    info: (area, event, fields) => emit('info', area, event, fields),
    debug: (area, event, fields) => emit('debug', area, event, fields),
    child: (area) => ({
      error: (event, err, fields) => logger.error(area, event, err, fields),
      warn: (event, fields) => logger.warn(area, event, fields),
      info: (event, fields) => logger.info(area, event, fields),
      debug: (event, fields) => logger.debug(area, event, fields)
    }),
    fileFailed: ({ index, code, message }) => {
      const fields: LogFields = { file_index: index }
      if (code && isCode(code)) fields.err_code = code as LogFields[string]
      emit('warn', 'import', 'import.file_failed', fields, {
        err_message: redactFileErrorMessage(message)
      })
    },
    flush: () => {},
    close: () => {
      closed = true
    }
  }
  return logger
}
