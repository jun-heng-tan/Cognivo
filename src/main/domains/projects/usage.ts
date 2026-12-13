// Per-project usage shared by the Overview and the Projects list, so both show the same figures.
// A project is the session's Project label; a session with no labels row yet is named after its
// folder (as in Sessions). Names merge ignoring case and keep the label's spelling.
import type Database from 'better-sqlite3'
import { costReason } from '@main/common/cost-reason'
import {
  projectCatalog,
  projectUsage,
  type ProjectKeyRow,
  type ProjectUsageRow
} from '@main/store/repositories/projects'
import { unlabelledCwds } from '@main/store/repositories/session-list'
import type { NullReason, ProjectChange, ProjectCost, ProjectKind } from '@shared/ipc-contract'
import { UNKNOWN_PROJECT, projectName } from '@main/common/project-name'

/** The project a row belongs to: its label, else its folder name. */
export const nameOf = (r: ProjectKeyRow): string => r.project ?? projectName(r.cwd)

/** NULL means "unknown": it adds as nothing, and two unknowns stay unknown (never 0). */
export const addNullable = (a: number | null, b: number | null): number | null =>
  a === null ? b : b === null ? a : a + b

/**
 * Groups rows by project name ignoring case. `start` creates the value for a new name, `add` folds a row
 * into it. The label's spelling wins over a folder fallback's.
 */
export function foldByName<R extends ProjectKeyRow, A extends { name: string }>(
  rows: R[],
  start: (name: string) => A,
  add: (acc: A, row: R) => void
): Map<string, A> {
  const out = new Map<string, A>()
  for (const r of rows) {
    const name = nameOf(r)
    const key = name.toLowerCase()
    let acc = out.get(key)
    if (acc === undefined) {
      acc = start(name)
      out.set(key, acc)
    } else if (r.project !== null) {
      acc.name = r.project
    }
    add(acc, r)
  }
  return out
}

export interface ProjectTotals {
  name: string
  /** Rollup rows. */
  n: number
  sessions: number
  /** Priced cost; null when nothing is priced. */
  cost: number | null
  unpriced: number
  incomplete: number
  ti: number | null
  tout: number | null
  tcr: number | null
  tcc: number | null
}

/** Totals with nothing added yet. */
export const emptyTotals = (name: string): ProjectTotals => ({
  name,
  n: 0,
  sessions: 0,
  cost: null,
  unpriced: 0,
  incomplete: 0,
  ti: null,
  tout: null,
  tcr: null,
  tcc: null
})

/** Adds a usage row (or a single rollup row, n = 1 and sessions = 0) to the totals, keeping NULL as unknown. */
export function addUsage(
  t: ProjectTotals,
  r: Pick<ProjectUsageRow, 'cost' | 'unpriced' | 'incomplete' | 'ti' | 'tout' | 'tcr' | 'tcc'> & {
    n?: number
    sessions?: number
  }
): void {
  t.n += r.n ?? 1
  t.sessions += r.sessions ?? 0
  t.cost = addNullable(t.cost, r.cost)
  t.unpriced += r.unpriced
  t.incomplete += r.incomplete
  t.ti = addNullable(t.ti, r.ti)
  t.tout = addNullable(t.tout, r.tout)
  t.tcr = addNullable(t.tcr, r.tcr)
  t.tcc = addNullable(t.tcc, r.tcc)
}

/** Usage per project in [lo, hi], keyed by the lower-case name. */
export function usageByProject(
  db: Database.Database,
  p: { lo: string; hi: string }
): Map<string, ProjectTotals> {
  return foldByName(projectUsage(db, p), emptyTotals, addUsage)
}

type CostTotals = Pick<ProjectTotals, 'n' | 'cost' | 'unpriced' | 'incomplete'>

/** Why a cost that has a value is still partial: unpriced messages first, then incomplete ones. */
const partialReason = (t: CostTotals): NullReason | undefined =>
  t.unpriced > 0 ? 'unpriced' : t.incomplete > 0 ? 'incomplete' : undefined

/** The cost with its reliability (PD5): a reason when null, or when partial. */
export function costOf(t: CostTotals): ProjectCost {
  const reason = costReason(t) ?? partialReason(t)
  return {
    microUsd: t.cost,
    label: 'estimated',
    unpricedCount: t.unpriced,
    incompleteCount: t.incomplete,
    ...(reason ? { reason } : {})
  }
}

export const isPartial = (t: CostTotals | undefined): boolean =>
  t !== undefined && (t.unpriced > 0 || t.incomplete > 0)

/**
 * The change against the previous period (spec §7.2). Hidden for All history, when either period is
 * not fully priced (or the current cost is null), and when the previous cost is null or 0.
 */
export function changeOf(
  cur: CostTotals,
  prev: Map<string, CostTotals> | null,
  key: string
): ProjectChange {
  if (prev === null) return { value: null, previousMicroUsd: null, reason: 'all_time' }
  const p = prev.get(key)
  const previousMicroUsd = p?.cost ?? null
  if (cur.cost === null || isPartial(cur) || isPartial(p))
    return { value: null, previousMicroUsd, reason: 'partial' }
  if (previousMicroUsd === null || previousMicroUsd === 0)
    return { value: null, previousMicroUsd, reason: 'no_previous' }
  return { value: (cur.cost - previousMicroUsd) / previousMicroUsd, previousMicroUsd }
}

/** Input + output + cache read + cache write; null when any kind is unknown (OD6). */
export const tokensOf = (t: Pick<ProjectTotals, 'ti' | 'tout' | 'tcr' | 'tcc'>): number | null =>
  t.ti === null || t.tout === null || t.tcr === null || t.tcc === null
    ? null
    : t.ti + t.tout + t.tcr + t.tcc

export interface ProjectIndexEntry {
  name: string
  /** Sessions labelled with it, plus folders of unlabelled sessions that carry the name. */
  sessions: number
  /** A session of it has no known folder. */
  nullCwd: boolean
}

/** Notes a name in the index; a label's spelling wins. */
export function noteProject(
  index: Map<string, ProjectIndexEntry>,
  name: string,
  sessions: number,
  nullCwd: boolean,
  isLabel: boolean
): void {
  const key = name.toLowerCase()
  const had = index.get(key)
  if (had === undefined) index.set(key, { name, sessions, nullCwd })
  else {
    had.sessions += sessions
    had.nullCwd ||= nullCwd
    if (isLabel) had.name = name
  }
}

/** Every project: labels (kept ones included) and folder names of unlabelled sessions, by lower-case name. */
export function projectIndex(db: Database.Database): Map<string, ProjectIndexEntry> {
  const index = new Map<string, ProjectIndexEntry>()
  for (const r of projectCatalog(db)) noteProject(index, r.name, r.sessions, r.nullCwd === 1, true)
  for (const cwd of unlabelledCwds(db)) noteProject(index, projectName(cwd), 1, cwd === null, false)
  return index
}

/** 'unused' without sessions; 'unknown' when named Unknown and a session has no folder; else 'normal'. */
export const kindOf = (key: string, e: ProjectIndexEntry): ProjectKind =>
  e.sessions === 0
    ? 'unused'
    : key === UNKNOWN_PROJECT.toLowerCase() && e.nullCwd
      ? 'unknown'
      : 'normal'
