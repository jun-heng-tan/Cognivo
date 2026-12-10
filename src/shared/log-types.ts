/** Shared logging types. No imports: usable from main, worker and renderer. */
export type LogLevel = 'error' | 'warn' | 'info' | 'debug'
export type LogArea =
  'main' | 'import' | 'ipc' | 'store' | 'renderer' | 'worker' | 'settings' | 'transcript'

export const LOG_LEVELS: readonly LogLevel[] = ['error', 'warn', 'info', 'debug']
export const LOG_AREAS: readonly LogArea[] = [
  'main',
  'import',
  'ipc',
  'store',
  'renderer',
  'worker',
  'settings',
  'transcript'
]

export const CODE_PATTERN = /^[A-Za-z0-9_.:-]{1,64}$/

declare const safeBrand: unique symbol
/** A short code string; only `code()` can produce one, so free text cannot be passed by accident. */
export type SafeString = string & { readonly [safeBrand]: true }

export type LogFields = Record<string, number | boolean | null | SafeString>

export function isCode(s: unknown): s is string {
  return typeof s === 'string' && CODE_PATTERN.test(s)
}

/** Brand a short code. Throws if the value is not a code (use for literals/enums only). */
export function code(s: string): SafeString {
  if (!CODE_PATTERN.test(s)) throw new Error('invalid log code')
  return s as SafeString
}
