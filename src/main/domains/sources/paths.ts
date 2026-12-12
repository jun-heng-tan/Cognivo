import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, isAbsolute, join, resolve, sep } from 'node:path'

export type SourceKind = 'claude_dir' | 'projects_dir' | 'jsonl_dir'
export interface PathOptions {
  homedir: string
  cwd?: string
}

/** Trim, expand a leading `~`, resolve to absolute, strip trailing separators. Null when empty. */
export function normalisePath(input: string, opts: PathOptions): string | null {
  const trimmed = input.trim()
  if (trimmed === '') return null
  let p = trimmed
  if (p === '~') p = opts.homedir
  else if (p.startsWith('~/') || p.startsWith('~\\')) p = join(opts.homedir, p.slice(2))
  if (!isAbsolute(p)) p = resolve(opts.cwd ?? process.cwd(), p)
  p = resolve(p)
  while (p.length > 1 && p.endsWith(sep) && !/^[A-Za-z]:\\$/.test(p)) p = p.slice(0, -1)
  return p
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

function hasJsonlDirectly(p: string): boolean {
  try {
    return readdirSync(p, { withFileTypes: true }).some(
      (e) => e.isFile() && e.name.endsWith('.jsonl')
    )
  } catch {
    return false
  }
}

/** The folder that is actually read for a (normalised) source path. */
export function resolveSourceRoot(path: string): { root: string; kind: SourceKind } {
  const projects = join(path, 'projects')
  if (isDir(projects)) return { root: projects, kind: 'claude_dir' }
  if (basename(path) === 'projects' && existsSync(path)) return { root: path, kind: 'projects_dir' }
  if (hasJsonlDirectly(path)) return { root: path, kind: 'jsonl_dir' }
  return { root: projects, kind: 'claude_dir' }
}

/** CLAUDE_CONFIG_DIR if set and non-empty, else `<home>/.claude`. */
export function defaultSourcePath(
  env: Record<string, string | undefined>,
  homedir: string
): string {
  const v = env.CLAUDE_CONFIG_DIR
  return v !== undefined && v.trim() !== '' ? v.trim() : join(homedir, '.claude')
}
