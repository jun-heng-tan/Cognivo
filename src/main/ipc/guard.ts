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

export interface HandleOptions<T, R> {
  /**
   * Validates the raw renderer input before the handler runs. Leave it out when the handler checks
   * consent first (a missing consent must answer 'no_consent', not an invalid-input error).
   */
  parse?: (input: unknown) => T
  /** True when the handler uses a database handle: it then rejects while a reset is in progress. */
  db: boolean
  /** Runs with the settled result, for logging. */
  after?: (result: Awaited<R>) => void
}

/**
 * Registers one channel. The sender check always runs first; registrars cannot skip it
 * because they only receive this function, never `ipcMain`.
 */
export type Handle = <T, R>(
  channel: string,
  options: HandleOptions<T, R>,
  handler: (input: T) => R
) => void

export { parseInput, parseOrThrow } from '@shared/parse-input'
