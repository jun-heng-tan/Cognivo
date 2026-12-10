import type { DatabaseDeleteResult } from '../../shared/ipc-contract'
import type { ResetResult } from '../store/reset'

/** Pure handler. Main re-checks the typed confirmation; the dialog text is only UI. */
export async function handleDatabaseDelete(
  input: unknown,
  reset: () => Promise<ResetResult>
): Promise<DatabaseDeleteResult> {
  const confirm =
    typeof input === 'object' && input !== null
      ? (input as { confirm?: unknown }).confirm
      : undefined
  if (confirm !== 'DELETE') return { ok: false, code: 'confirmation_required' }
  return reset()
}
