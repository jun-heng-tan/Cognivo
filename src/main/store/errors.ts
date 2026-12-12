/** True when SQLite gave up waiting for another writer (busy_timeout). */
export const isBusy = (e: unknown): boolean =>
  typeof e === 'object' &&
  e !== null &&
  'code' in e &&
  ((e as { code: unknown }).code === 'SQLITE_BUSY' ||
    (e as { code: unknown }).code === 'SQLITE_LOCKED')
