/** The project name of a session whose working folder is not known. */
export const UNKNOWN_PROJECT = 'Unknown'

/** The default project name of a folder: its last path segment only, never the full path. */
export function projectName(cwd: string | null): string {
  if (cwd === null) return UNKNOWN_PROJECT
  const seg = cwd.split(/[\\/]+/).filter((s) => s.length > 0)
  return seg.length > 0 ? seg[seg.length - 1]! : UNKNOWN_PROJECT
}
