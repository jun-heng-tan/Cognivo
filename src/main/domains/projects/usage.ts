// Per-project usage shared by the Overview and the Projects list, so both show the same figures.
// A project is the session's Project label; a session with no labels row yet is named after its
// folder (as in Sessions). Names merge ignoring case and keep the label's spelling.
import type Database from 'better-sqlite3'
import { projectUsage, type ProjectKeyRow } from '@main/store/repositories/projects'
import { projectName } from './name'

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

/** Usage per project in [lo, hi], keyed by the lower-case name. */
export function usageByProject(
  db: Database.Database,
  p: { lo: string; hi: string }
): Map<string, ProjectTotals> {
  return foldByName(
    projectUsage(db, p),
    (name): ProjectTotals => ({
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
    }),
    (t, r) => {
      t.n += r.n
      t.sessions += r.sessions
      t.cost = addNullable(t.cost, r.cost)
      t.unpriced += r.unpriced
      t.incomplete += r.incomplete
      t.ti = addNullable(t.ti, r.ti)
      t.tout = addNullable(t.tout, r.tout)
      t.tcr = addNullable(t.tcr, r.tcr)
      t.tcc = addNullable(t.tcc, r.tcc)
    }
  )
}
