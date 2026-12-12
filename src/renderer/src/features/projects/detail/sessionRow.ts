import type { ProjectSessionRow } from '@shared/ipc-contract'
import { formatDateTime } from '@renderer/lib/format'

/** The session's title, or "Untitled session · date, time" (as the Sessions card). Never prompt text. */
export function sessionTitle(row: ProjectSessionRow): string {
  if (row.title) return row.title
  return row.startedAt ? `Untitled session · ${formatDateTime(row.startedAt)}` : 'Untitled session'
}
