// Source folder checks shared by the transcript locator and the subagent description reader.
import { realpath } from 'node:fs/promises'
import { sep } from 'node:path'

export const inside = (path: string, root: string): boolean =>
  path.startsWith(root.endsWith(sep) ? root : root + sep)

/** The source folders with symlinks resolved; a folder that cannot be resolved is dropped. */
export async function resolveRoots(sourceRoots: string[]): Promise<string[]> {
  return (await Promise.all(sourceRoots.map((r) => realpath(r).catch(() => null)))).filter(
    (r): r is string => r !== null
  )
}
