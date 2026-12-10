import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { resolveSourceRoot } from './paths'

/** not_found: missing or unreadable. no_history: the folder exists but holds no `.jsonl` files. */
export type SourceStatus = 'found' | 'no_history' | 'not_found'
export interface SourceStatusResult {
  status: SourceStatus
  sessionFiles: number
}

function countJsonl(dir: string): number {
  let n = 0
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += countJsonl(join(dir, e.name))
    else if (e.isFile() && e.name.endsWith('.jsonl')) n++
  }
  return n
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/**
 * Scans a source once. Counts `.jsonl` files only; never reads file contents.
 * Called when a source is confirmed; the result is stored, not recomputed.
 */
export function sourceStatus(path: string): SourceStatusResult {
  const { root } = resolveSourceRoot(path)
  try {
    if (!statSync(root).isDirectory()) return { status: 'not_found', sessionFiles: 0 }
    const sessionFiles = countJsonl(root)
    return { status: sessionFiles === 0 ? 'no_history' : 'found', sessionFiles }
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code
    // The folder exists but has no projects folder yet: same as empty history.
    if ((code === 'ENOENT' || code === 'ENOTDIR') && isDir(path))
      return { status: 'no_history', sessionFiles: 0 }
    // Missing or unreadable.
    return { status: 'not_found', sessionFiles: 0 }
  }
}
