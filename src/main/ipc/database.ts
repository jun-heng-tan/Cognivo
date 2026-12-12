import { databaseDeleteRequestSchema } from '@shared/contract/app.schema'
import type { DatabaseDeleteResult } from '@shared/ipc-contract'
import type { ResetResult } from '@main/store/reset'
import { IPC_CHANNELS } from '@shared/ipc-contract'
import { code } from '@shared/log-types'
import type { ScopedLogger } from '@main/logging/logger'
import { parseInput, type Handle } from './guard'

/** Pure handler. Main re-checks the typed confirmation; the dialog text is only UI. */
export async function handleDatabaseDelete(
  input: unknown,
  reset: () => Promise<ResetResult>
): Promise<DatabaseDeleteResult> {
  const request = parseInput(databaseDeleteRequestSchema, input)
  if (request?.confirm !== 'DELETE') return { ok: false, code: 'confirmation_required' }
  return reset()
}

export function registerDatabaseHandlers(
  handle: Handle,
  reset: () => Promise<ResetResult>,
  log: ScopedLogger
): void {
  // Not a db channel: this is the reset itself, which has to run while the guard is closing handles.
  handle(
    IPC_CHANNELS.databaseDelete,
    {
      db: false,
      after: (result) =>
        log.info(
          'database.delete',
          result.ok ? { ok: true } : { ok: false, code: code(result.code) }
        )
    },
    (input: unknown) => handleDatabaseDelete(input, reset)
  )
}
