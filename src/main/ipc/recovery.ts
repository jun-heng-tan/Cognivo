import type { BootInfo, RecoveryCode } from '@shared/ipc-contract'
import type { BootResult } from '@main/app/boot'

/** Pure handlers: no Electron imports, so they test in plain Node. */
export function bootInfoFrom(boot: BootResult): BootInfo {
  if (boot.kind === 'ok') return { state: 'ok' }
  const info: BootInfo = { state: 'recovery', code: boot.code }
  if (boot.userVersion !== undefined) info.userVersion = boot.userVersion
  if (boot.appSchemaVersion !== undefined) info.appSchemaVersion = boot.appSchemaVersion
  return info
}

/** Reset is only meaningful (and only allowed) in recovery state. */
export async function handleRecoveryReset(
  recoveryCode: RecoveryCode | undefined,
  reset: () => Promise<{ ok: boolean }>
): Promise<{ ok: boolean }> {
  if (recoveryCode === undefined) return { ok: false }
  const r = await reset()
  return { ok: r.ok }
}

/** Quit-only escape is offered for newer_version; main re-checks. */
export function handleRecoveryQuit(
  recoveryCode: RecoveryCode | undefined,
  exit: () => void
): { ok: boolean } {
  if (recoveryCode !== 'newer_version') return { ok: false }
  exit()
  return { ok: true }
}
