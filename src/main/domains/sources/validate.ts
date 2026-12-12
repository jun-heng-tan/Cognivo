import { realpathSync } from 'node:fs'
import { sep } from 'node:path'
import { normalisePath, resolveSourceRoot, type PathOptions } from './paths'
import { sourceStatus } from './status'

export type ValidationCode = 'ok' | 'empty' | 'duplicate' | 'nested' | 'not_found' | 'no_history'
export interface ValidationResult {
  normalised: string
  resolvedRoot: string
  level: 'ok' | 'warning' | 'error'
  code: ValidationCode
}

function real(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

function contains(outer: string, inner: string): boolean {
  const o = outer.endsWith(sep) ? outer : outer + sep
  return inner.startsWith(o)
}

function relation(a: string, b: string): 'same' | 'nested' | null {
  if (a === b) return 'same'
  return contains(a, b) || contains(b, a) ? 'nested' : null
}

/** Pure of renderer concerns: returns codes only, the renderer picks the message. */
export function validateSource(
  input: string,
  existing: string[],
  opts: PathOptions
): ValidationResult {
  const normalised = normalisePath(input, opts)
  if (normalised === null) {
    return { normalised: '', resolvedRoot: '', level: 'error', code: 'empty' }
  }
  const { root } = resolveSourceRoot(normalised)
  const base = { normalised, resolvedRoot: root }

  const mine = [real(normalised), real(root)]
  let nested = false
  for (const e of existing) {
    const n = normalisePath(e, opts)
    if (n === null) continue
    const theirs = [real(n), real(resolveSourceRoot(n).root)]
    for (const a of mine) {
      for (const b of theirs) {
        const r = relation(a, b)
        if (r === 'same') return { ...base, level: 'error', code: 'duplicate' }
        if (r === 'nested') nested = true
      }
    }
  }
  if (nested) return { ...base, level: 'error', code: 'nested' }

  const s = sourceStatus(normalised)
  if (s.status === 'not_found') return { ...base, level: 'warning', code: 'not_found' }
  if (s.status === 'no_history') return { ...base, level: 'warning', code: 'no_history' }
  return { ...base, level: 'ok', code: 'ok' }
}
