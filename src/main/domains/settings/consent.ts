import type { ConsentState } from '@shared/ipc-contract'
import { clearTranscripts } from '@main/domains/transcript/cache'
import type { SettingsStore } from './settings-store'

/** True while consent is granted. */
export const granted = (settings: SettingsStore): boolean =>
  settings.getConsentState().status === 'granted'

export function getConsent(settings: SettingsStore): ConsentState {
  return { ...settings.getConsentState() }
}

/**
 * Grant never starts a sync. A re-grant after revoke/outdated flags the "Sync now" prompt,
 * but only when sources exist.
 */
export function grantConsent(settings: SettingsStore): ConsentState {
  const previous = settings.getConsentState().status
  const state = settings.grantConsent()
  if ((previous === 'revoked' || previous === 'outdated') && settings.getSources().length > 0) {
    settings.setSourcesChangedSinceSync(true)
  }
  return { ...state }
}

/** Quit from the first-run consent pop-up. Only allowed while consent has never been given. */
export function quitBeforeConsent(settings: SettingsStore, quit: () => void): { ok: boolean } {
  const state = settings.getConsentState()
  if (state.status !== 'not_granted' || state.grantedAt !== null) return { ok: false }
  quit()
  return { ok: true }
}

/**
 * Cancels a running sync and flips consent; stored data is not deleted. Message text held in
 * memory must not outlive the consent, so the transcript cache is dropped too.
 */
export function revokeConsent(
  settings: SettingsStore,
  runner: { cancel: () => void }
): ConsentState {
  const state = settings.revokeConsent()
  runner.cancel()
  clearTranscripts()
  return { ...state }
}
