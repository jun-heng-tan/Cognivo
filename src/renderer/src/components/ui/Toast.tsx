import { useEffect, useRef } from 'react'

export const TOAST_MS = 5000

export interface ToastMessage {
  /** What happened, with the action's name: "Deleted tag “auth”". */
  title: string
  detail?: string
}

/**
 * Confirms that an action happened, then goes away. Errors stay inline instead. Pass a new message
 * object for each event: the timer restarts.
 */
export function Toast({
  message,
  onDismiss
}: {
  message: ToastMessage | null
  onDismiss: () => void
}): React.JSX.Element {
  const dismiss = useRef(onDismiss)
  useEffect(() => {
    dismiss.current = onDismiss
  })
  useEffect(() => {
    if (!message) return
    const t = setTimeout(() => dismiss.current(), TOAST_MS)
    return () => clearTimeout(t)
  }, [message])
  // The live region is always mounted, so a new message is announced.
  return (
    <div role="status" className="pointer-events-none fixed right-4 bottom-4 z-50 max-w-[90vw]">
      {message ? (
        <div className="rounded-overlay border border-rule bg-panel px-4 py-3 text-sm shadow-overlay">
          <p className="m-0 font-semibold">{message.title}</p>
          {message.detail ? <p className="m-0 text-ink-muted">{message.detail}</p> : null}
        </div>
      ) : null}
    </div>
  )
}
