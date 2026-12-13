import { IPC_CHANNELS } from '@shared/ipc-contract'
import { code } from '@shared/log-types'
import type { ScopedLogger } from '@main/logging/logger'
import {
  getConsent,
  grantConsent,
  quitBeforeConsent,
  revokeConsent
} from '@main/domains/settings/consent'
import type { SettingsStore } from '@main/domains/settings/settings-store'
import { clearTranscripts } from '@main/domains/transcript/cache'
import type { Handle } from './guard'

/** Reading consent is allowed in every boot state, recovery included. */
export function registerConsentReadHandler(
  handle: Handle,
  settings: SettingsStore,
  log: ScopedLogger
): void {
  handle(
    IPC_CHANNELS.consentGet,
    { db: false, after: (state) => log.info('consent.get', { status: code(state.status) }) },
    () => getConsent(settings)
  )
}

/** Changing consent (and quitting from the consent pop-up) exists only in a normal boot. `quit` is injected so this file needs no Electron import. */
export function registerConsentHandlers(
  handle: Handle,
  settings: SettingsStore,
  runner: { cancel: () => void },
  quit: () => void,
  log: ScopedLogger
): void {
  handle(
    IPC_CHANNELS.consentGrant,
    { db: false, after: (state) => log.info('consent.grant', { status: code(state.status) }) },
    () => grantConsent(settings)
  )
  handle(
    IPC_CHANNELS.consentRevoke,
    { db: false, after: (state) => log.info('consent.revoke', { status: code(state.status) }) },
    () => revokeConsent(settings, runner, clearTranscripts)
  )
  handle(IPC_CHANNELS.appQuit, { db: false }, () => quitBeforeConsent(settings, quit))
}
