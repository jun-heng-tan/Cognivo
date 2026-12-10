/**
 * Canonical model id: trimmed, lower-cased, with a trailing `[1m]`-style context suffix and a
 * trailing -YYYYMMDD date stripped. Nothing else is touched: unrelated models never match.
 */
export function normalizeModelId(id: string): string {
  return id
    .trim()
    .toLowerCase()
    .replace(/\[[a-z0-9]+\]$/, '')
    .replace(/-\d{8}$/, '')
}
