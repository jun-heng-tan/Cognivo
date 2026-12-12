// CSV builders for the Projects export (spec §8, Projects_Implementation §3b). Pure: they format the
// list and detail results the page shows, so the numbers are the page's. Unknown values are empty cells,
// never 0. No conversation text: only the session title and project, task, task type and tag names.
import type {
  ProjectCost,
  ProjectDetail,
  ProjectListPage,
  ProjectRow,
  ProjectSessionRow
} from '@shared/ipc-contract'
import { matchesProjectSearch } from '@shared/projects'

export const CSV_BOM = '﻿'
export const CSV_EOL = '\r\n'

export const LIST_COLUMNS = [
  'project',
  'project_kind',
  'cost_usd',
  'cost_status',
  'cost_change_pct',
  'cost_change_status',
  'previous_cost_usd',
  'tokens_total',
  'sessions',
  'active_days',
  'last_activity',
  'avg_rating',
  'rated_sessions',
  'range_start',
  'range_end'
] as const

export const DETAIL_COLUMNS = [
  'session_id',
  'started_at',
  'title',
  'project',
  'task',
  'task_types',
  'tags',
  'rating',
  'cost_usd',
  'cost_status',
  'tokens_total',
  'input_tokens',
  'output_tokens',
  'cache_read_tokens',
  'cache_write_tokens',
  'range_start',
  'range_end'
] as const

/** A text cell is guarded against formula injection; a number cell is written as is. */
export type Cell = { t: 'text'; v: string | null } | { t: 'num'; v: string | null }

export const text = (v: string | null | undefined): Cell => ({ t: 'text', v: v ?? null })
export const num = (v: string | null): Cell => ({ t: 'num', v })

/** A leading ' keeps a spreadsheet from reading the text as a formula (OWASP CSV injection). */
export function guardText(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
}

/** RFC 4180: quoted when it holds a quote, comma, CR or LF, or has leading or trailing whitespace. */
export function quoteCell(v: string): string {
  return /[",\r\n]|^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}

function cellText(c: Cell): string {
  if (c.v === null) return ''
  return quoteCell(c.t === 'text' ? guardText(c.v) : c.v)
}

/** BOM, header, then one CRLF-terminated record per row. */
export function toCsv(header: readonly string[], rows: readonly Cell[][]): string {
  const lines = [header.join(','), ...rows.map((r) => r.map(cellText).join(','))]
  return CSV_BOM + lines.map((l) => l + CSV_EOL).join('')
}

/** Exact USD from integer micro-dollars, trailing zeros trimmed ("12.3456", "0.000001", "0"). */
export function usd(micro: number | null | undefined): string | null {
  if (micro === null || micro === undefined || !Number.isFinite(micro)) return null
  const m = Math.round(micro)
  const sign = m < 0 ? '-' : ''
  const abs = Math.abs(m)
  const whole = Math.floor(abs / 1_000_000)
  const frac = String(abs % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '')
  return `${sign}${whole}${frac ? `.${frac}` : ''}`
}

/** ISO 8601 UTC with ms and Z; empty when missing or unparseable. */
export function isoOrEmpty(s: string | null | undefined): string | null {
  if (s === null || s === undefined) return null
  const ms = Date.parse(s)
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

export function int(n: number | null | undefined): string | null {
  return n === null || n === undefined || !Number.isFinite(n) ? null : String(Math.round(n))
}

/** A fraction as a percentage rounded to one decimal (0.234 → "23.4"). */
export function pct(fraction: number | null | undefined): string | null {
  if (fraction === null || fraction === undefined || !Number.isFinite(fraction)) return null
  const v = Math.round(fraction * 1000) / 10
  return String(v === 0 ? 0 : v)
}

/** At most two decimals. */
export function round2(n: number | null | undefined): string | null {
  if (n === null || n === undefined || !Number.isFinite(n)) return null
  return String(Math.round(n * 100) / 100)
}

/** complete, partial_unpriced, partial_incomplete, unpriced, incomplete, pricing_unavailable, no_usage. */
export function costStatus(cost: ProjectCost | null): string {
  if (cost === null) return 'no_usage'
  if (cost.microUsd === null) return cost.reason ?? 'pricing_unavailable'
  return cost.reason ? `partial_${cost.reason}` : 'complete'
}

function listRow(r: ProjectRow, range: ProjectListPage['range']): Cell[] {
  return [
    text(r.name),
    text(r.kind),
    num(usd(r.cost?.microUsd)),
    text(costStatus(r.cost)),
    num(pct(r.change?.value)),
    text(r.change === null ? 'no_usage' : (r.change.reason ?? '')),
    num(usd(r.change?.previousMicroUsd)),
    num(int(r.tokens)),
    num(int(r.sessions)),
    num(int(r.activeDays)),
    text(isoOrEmpty(r.lastActivity)),
    num(round2(r.rating?.avg)),
    num(int(r.rating?.rated)),
    text(isoOrEmpty(range.fromIso)),
    text(isoOrEmpty(range.toIso))
  ]
}

/** One row per project of the list that matches the search, in the list's order (cost highest first). */
export function listCsv(page: ProjectListPage, search: string): string {
  const rows = page.rows.filter((r) => matchesProjectSearch(r.name, search))
  return toCsv(
    LIST_COLUMNS,
    rows.map((r) => listRow(r, page.range))
  )
}

function detailRow(s: ProjectSessionRow, d: ProjectDetail): Cell[] {
  const k = s.tokensByKind
  return [
    text(s.sessionId),
    text(isoOrEmpty(s.startedAt)),
    text(s.title),
    text(d.name),
    text(s.task),
    text(s.taskTypes.length ? s.taskTypes.join('; ') : null),
    text(s.tags.length ? s.tags.join('; ') : null),
    num(int(s.rating)),
    num(usd(s.cost.microUsd)),
    text(costStatus(s.cost)),
    num(int(s.tokens)),
    num(int(k.input)),
    num(int(k.output)),
    num(int(k.cacheRead)),
    num(int(k.cacheWrite)),
    text(isoOrEmpty(d.range.fromIso)),
    text(isoOrEmpty(d.range.toIso))
  ]
}

/** One row per session of the project with usage in the range, newest start first. */
export function detailCsv(detail: ProjectDetail): string {
  return toCsv(
    DETAIL_COLUMNS,
    detail.sessions.map((s) => detailRow(s, detail))
  )
}
