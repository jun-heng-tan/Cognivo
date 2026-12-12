import { databaseDeleteRequestSchema } from '@shared/contract/app.schema'
import type { DatabaseDeleteResult } from '@shared/ipc-contract'
import type { ResetResult } from '@main/store/reset'
import { parseInput } from './guard'

/** Pure handler. Main re-checks the typed confirmation; the dialog text is only UI. */
export async function handleDatabaseDelete(
  input: unknown,
  reset: () => Promise<ResetResult>
): Promise<DatabaseDeleteResult> {
  const request = parseInput(databaseDeleteRequestSchema, input)
  if (request?.confirm !== 'DELETE') return { ok: false, code: 'confirmation_required' }
  return reset()
}
