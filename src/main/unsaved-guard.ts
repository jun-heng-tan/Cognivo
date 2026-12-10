// Holds back a window close or a quit while the session detail has unsaved edits (Sessions plan D14).
// No electron import, so it is unit-testable. The renderer reports its state and shows the leave dialog;
// "Discard and leave" calls confirm(), which finishes the close or quit that was held back.
import type { LeaveKind } from '../shared/ipc-contract'

export interface UnsavedGuardDeps {
  /** Asks the renderer to show the leave dialog. */
  request: (kind: LeaveKind) => void
  closeWindow: () => void
  quit: () => void
}

export interface UnsavedGuard {
  setUnsaved: (unsaved: boolean) => void
  /** The window 'close' listener. */
  onWindowClose: (event: { preventDefault: () => void }) => void
  /** Runs before the quit handler. Returns true when the quit was held back. */
  onBeforeQuit: (event: { preventDefault: () => void }) => boolean
  confirm: () => void
}

export function createUnsavedGuard(deps: UnsavedGuardDeps): UnsavedGuard {
  let unsaved = false
  let pending: LeaveKind | null = null
  const hold = (event: { preventDefault: () => void }, kind: LeaveKind): boolean => {
    if (!unsaved) return false
    event.preventDefault()
    // A quit outranks a close: Discard and leave then quits.
    if (pending !== 'quit') pending = kind
    deps.request(kind)
    return true
  }
  return {
    // Leaves `pending` alone: Discard and leave clears the edits (and reports that) before it confirms.
    setUnsaved: (v) => {
      unsaved = v
    },
    onWindowClose: (event) => {
      hold(event, 'close')
    },
    onBeforeQuit: (event) => hold(event, 'quit'),
    confirm: () => {
      const action = pending
      unsaved = false
      pending = null
      if (action === 'quit') deps.quit()
      else if (action === 'close') deps.closeWindow()
    }
  }
}
