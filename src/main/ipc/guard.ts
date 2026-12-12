import { sessionIdSchema } from '@shared/contract/common.schema'
import type { SettingsStore } from '@main/domains/settings/settings-store'

/** Wraps a database-touching handler: while a reset is in progress it rejects before any handle is used. */
export function withDb<A extends unknown[], R>(
  isResetting: () => boolean,
  handler: (...args: A) => R
): (...args: A) => R {
  return (...args: A): R => {
    if (isResetting()) throw new Error('database_unavailable')
    return handler(...args)
  }
}

export { parseInput, parseOrThrow } from '@shared/parse-input'

/** A non-empty session id of sane length. */
export const isSessionId = (v: unknown): v is string => sessionIdSchema.safeParse(v).success

/** True while consent is granted. */
export const granted = (settings: SettingsStore): boolean =>
  settings.getConsentState().status === 'granted'

/** True when SQLite gave up waiting for another writer (busy_timeout). */
export const isBusy = (e: unknown): boolean =>
  typeof e === 'object' &&
  e !== null &&
  'code' in e &&
  ((e as { code: unknown }).code === 'SQLITE_BUSY' ||
    (e as { code: unknown }).code === 'SQLITE_LOCKED')
