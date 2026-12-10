import { app } from 'electron'
import { join } from 'node:path'
import { isCode, type LogArea } from '../../shared/log-types'
import { createLogger, getLogDir, resolveLogLevel, type Logger, type ScopedLogger } from './logger'
import type { LogLevel } from '../../shared/log-types'

/** Electron-aware logger setup for the main process. Other main modules call getLogger(area). */
let root: Logger | undefined
let settings: { filePath?: string; level: LogLevel } | undefined

export function getLogSettings(): { filePath?: string; level: LogLevel } {
  if (!settings) {
    const level = resolveLogLevel(process.env, app.isPackaged)
    const toFile = app.isPackaged || process.env['COGNIVO_LOG_TO_FILE'] === '1'
    settings = {
      level,
      filePath: toFile ? join(getLogDir(app.getPath('userData')), 'app.log') : undefined
    }
  }
  return settings
}

export function getRootLogger(): Logger {
  if (!root) {
    const s = getLogSettings()
    root = createLogger({ level: s.level, filePath: s.filePath, console: !app.isPackaged })
  }
  return root
}

export function getLogger(area: LogArea): ScopedLogger {
  return getRootLogger().child(area)
}

/** Coerce an external enum-like string into a loggable code. */
export function codeOr(value: unknown, fallback = 'unknown'): string {
  return isCode(value) ? value : fallback
}
