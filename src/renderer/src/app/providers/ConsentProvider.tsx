import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ConsentState } from '@shared/ipc-contract'
import { ipc } from '../../data/ipc'
import { ConsentModal } from '../../features/consent/ConsentModal'

export interface ConsentApi {
  /** null until the first read finishes. */
  state: ConsentState | null
  granted: boolean
  refresh: () => Promise<void>
  /**
   * Grants consent in main. Rejects when the result is not granted. Starts no sync. The visible
   * state changes only on finishGrant, so the pop-up can continue to source setup first.
   */
  grant: () => Promise<void>
  /** Publishes the granted state and closes the dialog. Called when the pop-up flow is over. */
  finishGrant: () => void
  revoke: () => Promise<void>
  /** Opens the dismissible consent details dialog (used from Settings). */
  requestGrant: () => void
  /** True after the user chose "Not now" on the launch pop-up. Session only, never saved. */
  notNow: boolean
  dismissLaunchPrompt: () => void
  /** True after a Re-grant finished, until the user closes the confirmation. */
  regranted: boolean
  clearRegranted: () => void
}

const ConsentContext = createContext<ConsentApi | null>(null)

/** Fail closed: if main cannot answer, behave as not granted. */
const UNKNOWN: ConsentState = {
  status: 'not_granted',
  grantedAt: null,
  policyVersion: 0,
  currentPolicyVersion: 1
}

/** Owns consent state in one place for Shell, the pop-up and the Settings pages. */
export function ConsentProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [state, setState] = useState<ConsentState | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [notNow, setNotNow] = useState(false)
  const [regranted, setRegranted] = useState(false)

  const refresh = useCallback(async () => {
    try {
      setState(await ipc.consentGet())
    } catch {
      setState(UNKNOWN)
    }
  }, [])

  useEffect(() => {
    let stale = false
    ipc
      .consentGet()
      .catch(() => UNKNOWN)
      .then((s) => {
        if (!stale) setState(s)
      })
    return () => {
      stale = true
    }
  }, [])

  const pending = useRef<ConsentState | null>(null)
  const grant = useCallback(async () => {
    const next = await ipc.consentGrant()
    if (next.status !== 'granted') {
      setState(next)
      throw new Error('not granted')
    }
    pending.current = next
  }, [])

  const finishGrant = useCallback(() => {
    const wasGranted = state?.grantedAt != null
    if (pending.current) setState(pending.current)
    if (wasGranted) setRegranted(true)
    pending.current = null
    setDialogOpen(false)
  }, [state])

  const revoke = useCallback(async () => {
    setState(await ipc.consentRevoke())
  }, [])

  const requestGrant = useCallback(() => setDialogOpen(true), [])
  const dismissLaunchPrompt = useCallback(() => setNotNow(true), [])
  const clearRegranted = useCallback(() => setRegranted(false), [])

  const api = useMemo<ConsentApi>(
    () => ({
      state,
      granted: state?.status === 'granted',
      refresh,
      grant,
      finishGrant,
      revoke,
      requestGrant,
      notNow,
      dismissLaunchPrompt,
      regranted,
      clearRegranted
    }),
    [
      state,
      refresh,
      grant,
      finishGrant,
      revoke,
      requestGrant,
      notNow,
      dismissLaunchPrompt,
      regranted,
      clearRegranted
    ]
  )

  return (
    <ConsentContext.Provider value={api}>
      {children}
      {dialogOpen ? (
        <ConsentModal
          onGrant={grant}
          onFinish={finishGrant}
          skipSetup={state?.status === 'outdated'}
          onCancel={() => setDialogOpen(false)}
        />
      ) : null}
    </ConsentContext.Provider>
  )
}

export function useConsent(): ConsentApi {
  const ctx = useContext(ConsentContext)
  if (!ctx) throw new Error('useConsent must be used inside ConsentProvider')
  return ctx
}
