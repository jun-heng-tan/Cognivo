import type { ConsentState } from '@shared/ipc-contract'
import type { SettingsStore } from '@main/domains/settings/settings-store'

/** Pure handlers: no Electron imports, so they test in plain Node. */
export function handleConsentGet(settings: SettingsStore): ConsentState {
  return { ...settings.getConsentState() }
}

/**
 * Grant never starts a sync. A re-grant after revoke/outdated flags the "Sync now" prompt,
 * but only when sources exist.
 */
export function handleConsentGrant(settings: SettingsStore): ConsentState {
  const previous = settings.getConsentState().status
  const state = settings.grantConsent()
  if ((previous === 'revoked' || previous === 'outdated') && settings.getSources().length > 0) {
    settings.setSourcesChangedSinceSync(true)
  }
  return { ...state }
}

/** Quit from the first-run consent pop-up. Only allowed while consent has never been given. */
export function handleAppQuit(settings: SettingsStore, quit: () => void): { ok: boolean } {
  const state = settings.getConsentState()
  if (state.status !== 'not_granted' || state.grantedAt !== null) return { ok: false }
  quit()
  return { ok: true }
}

/** Cancels a running sync and flips consent; stored data is not deleted. */
export function handleConsentRevoke(
  settings: SettingsStore,
  runner: { cancel: () => void }
): ConsentState {
  const state = settings.revokeConsent()
  runner.cancel()
  return { ...state }
}
