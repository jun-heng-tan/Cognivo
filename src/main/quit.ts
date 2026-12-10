// Quit handling for 'before-quit'. No electron import, so it is unit-testable.

export interface QuitDeps {
  /** Cancels the import and waits for the worker; undefined when no importer runs (recovery). */
  shutdownRunner?: (timeoutMs: number) => Promise<unknown>
  closeHandles: () => void
  /** Ends the process at once. Must be app.exit, not app.quit: on macOS a second app.quit()
   *  after a prevented 'before-quit' can close the window yet leave the app in the dock. */
  exit: (code: number) => void
  log?: (event: string) => void
}

export interface QuitHandler {
  /** The 'before-quit' listener. */
  onBeforeQuit: (event: { preventDefault: () => void }) => void
  /** True once a quit has started; the dock 'activate' handler must not open a window then. */
  isQuitting: () => boolean
}

export function createQuitHandler(deps: QuitDeps): QuitHandler {
  let quitting = false
  return {
    isQuitting: () => quitting,
    onBeforeQuit: (event) => {
      event.preventDefault() // pause the quit; we end the process ourselves below
      if (quitting) return // cleanup already under way
      quitting = true
      void (deps.shutdownRunner?.(3000) ?? Promise.resolve())
        .catch(() => undefined) // a failed shutdown must not stop the quit
        .finally(() => {
          try {
            deps.closeHandles()
          } catch {
            // ignore: we are exiting anyway
          }
          deps.log?.('app.quit')
          deps.exit(0)
        })
    }
  }
}
