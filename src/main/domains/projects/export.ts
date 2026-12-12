// The Projects CSV export (spec §8, PD14). Builds the file from the same list and detail results the
// page shows, then asks the injected save dialog for a path and writes it. Every database read happens
// before the first await, so the IPC reset guard covers it and no handle is used after the dialog.
import type Database from 'better-sqlite3'
import { projectExportRequestSchema } from '@shared/contract/projects.schema'
import type {
  DashboardSelection,
  ProjectExportRequest,
  ProjectExportResult
} from '@shared/ipc-contract'
import { parseInput } from '@shared/parse-input'
import { parseDashboardRequest } from '@main/domains/dashboard/dashboard'
import { defaultTimeZone, formatYmd, localYmd } from '@main/domains/dashboard/time'
import { granted } from '@main/domains/settings/consent'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { detailCsv, listCsv } from './csv'
import { projectDetail } from './detail'
import { listProjects, type ProjectListOptions } from './list'

export interface ProjectExportDeps {
  /** Production wraps dialog.showSaveDialog (Downloads folder, CSV filter). Null when cancelled. */
  showSaveDialog: (defaultFileName: string) => Promise<string | null>
  writeFile: (path: string, data: string) => Promise<void>
}

export type ProjectExportOptions = ProjectListOptions

/** Returns the validated request (custom range clamped to today), or null for anything else. */
export function parseProjectExportRequest(
  input: unknown,
  opts: ProjectExportOptions = {}
): ProjectExportRequest | null {
  const r = parseInput(projectExportRequestSchema, input)
  if (r === null) return null
  const selection = parseDashboardRequest(r.selection, opts)
  return selection === null ? null : { ...r, selection }
}

const RANGE_SLUG: Record<string, string> = {
  today: 'today',
  '7d': '7-days',
  '30d': '30-days',
  all: 'all-history'
}

function rangeSlug(s: DashboardSelection): string {
  return s.range === 'custom' ? `${s.from}-to-${s.to}` : (RANGE_SLUG[s.range] ?? s.range)
}

/** Only [A-Za-z0-9._-]; other runs become '-', trimmed, at most 60 characters. */
export function safeFilePart(name: string, fallback = 'project'): string {
  const s = name
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60)
    .replace(/[-.]+$/g, '')
  return s === '' ? fallback : s
}

/** cognivo-projects-<range>-<today>.csv or cognivo-project-<name>-<range>-<today>.csv (local today). */
export function exportFileName(req: ProjectExportRequest, nowMs: number, timeZone: string): string {
  const today = formatYmd(localYmd(nowMs, timeZone))
  const range = rangeSlug(req.selection)
  return req.kind === 'list'
    ? `cognivo-projects-${range}-${today}.csv`
    : `cognivo-project-${safeFilePart(req.project)}-${range}-${today}.csv`
}

/**
 * Refuses unless consent is granted (checked before parsing). Validates the untrusted request, builds
 * the CSV, then opens the save dialog. `not_found` (no dialog) when the project no longer exists.
 * Throws 'Invalid projects request' on invalid input and 'Export failed' when the file cannot be written.
 */
export async function exportProjects(
  input: unknown,
  db: Database.Database,
  settings: SettingsStore,
  deps: ProjectExportDeps,
  opts: ProjectExportOptions = {}
): Promise<ProjectExportResult> {
  if (!granted(settings)) return { ok: false, error: 'no_consent' }
  const request = parseProjectExportRequest(input, opts)
  if (request === null) throw new Error('Invalid projects request')

  let csv: string
  if (request.kind === 'list') {
    csv = listCsv(listProjects(db, request.selection, opts), request.search)
  } else {
    const detail = projectDetail(db, request.selection, request.project, opts)
    if (detail === null) return { ok: false, error: 'not_found' }
    csv = detailCsv(detail)
  }

  const nowMs = (opts.now?.() ?? new Date()).getTime()
  const name = exportFileName(request, nowMs, opts.timeZone ?? defaultTimeZone())
  const path = await deps.showSaveDialog(name)
  if (path === null) return { ok: true, status: 'cancelled' }
  try {
    await deps.writeFile(path, csv)
  } catch {
    throw new Error('Export failed')
  }
  return { ok: true, status: 'saved', path }
}
