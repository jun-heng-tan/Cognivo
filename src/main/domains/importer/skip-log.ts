import type { ScopedLogger } from '@main/logging/logger'

/** Once per run, only when something was skipped. Counts per reason code; reasons are normalised
 *  (text after ':' dropped, non-code characters removed) so file-derived names never reach the log. */
export function logLinesSkipped(
  importLog: ScopedLogger,
  linesSkipped: Record<string, number>
): void {
  const by: Record<string, number> = {}
  let total = 0
  for (const [reason, n] of Object.entries(linesSkipped)) {
    const base =
      reason
        .split(':')[0]
        .replace(/[^A-Za-z0-9_]/g, '')
        .slice(0, 48) || 'other'
    by[`skipped_${base}`] = (by[`skipped_${base}`] ?? 0) + n
    total += n
  }
  if (total > 0) importLog.info('import.lines_skipped', { total, ...by })
}

/** Once per run, only when an imported file carries a Claude Code version other than the tested one.
 *  A file count only: the version text comes from the file and never reaches the log. */
export function logUntestedVersion(importLog: ScopedLogger, files: number): void {
  if (files > 0) importLog.info('import.untested_version', { files })
}
