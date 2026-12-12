export interface Ymd {
  y: number
  m: number
  d: number
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/

/** A real calendar day from 'YYYY-MM-DD', or null (rejects 2026-02-30, 2026-1-01, non-strings). */
export function parseYmd(s: unknown): Ymd | null {
  if (typeof s !== 'string') return null
  const m = YMD_RE.exec(s)
  if (!m) return null
  const v = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }
  const t = new Date(Date.UTC(v.y, v.m - 1, v.d))
  return t.getUTCFullYear() === v.y && t.getUTCMonth() + 1 === v.m && t.getUTCDate() === v.d
    ? v
    : null
}
