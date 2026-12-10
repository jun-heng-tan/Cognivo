import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { CloseIcon, IconButton } from './IconButton'

export interface ModalProps {
  title: string
  /** Called for Esc, outside click and the close button. Only used when `dismissible`. */
  onClose?: () => void
  /** When false there is no close button, and Esc and outside click do nothing. */
  dismissible?: boolean
  children: ReactNode
  /** Action buttons, right-aligned. */
  footer?: ReactNode
  /** Id of the element that describes the dialog. Defaults to the whole body. */
  describedBy?: string
  /** `wide` is for dialogs that hold a table or form, `xwide` for two panes. Both shrink to the window on narrow screens. */
  size?: 'default' | 'wide' | 'xwide'
}

const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]'

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !(el as HTMLButtonElement).disabled && el.getAttribute('tabindex') !== '-1'
  )
}

/**
 * Makes everything outside `el` inert (and so hidden from assistive technology) while it is
 * mounted: the siblings of `el` and of each of its ancestors. Returns the undo.
 */
function inertOutside(el: HTMLElement): () => void {
  const changed: HTMLElement[] = []
  let node: HTMLElement = el
  while (node.parentElement && node !== document.body) {
    for (const sib of Array.from(node.parentElement.children)) {
      if (sib === node || !(sib instanceof HTMLElement) || sib.hasAttribute('inert')) continue
      if (sib.tagName === 'SCRIPT' || sib.tagName === 'STYLE') continue
      sib.setAttribute('inert', '')
      changed.push(sib)
    }
    node = node.parentElement
  }
  return () => changed.forEach((s) => s.removeAttribute('inert'))
}

/**
 * A modal dialog: mounted means open. Opens with focus on `[data-autofocus]` or the first control,
 * traps focus, makes the page behind it inert, and gives focus back to the opener on close.
 */
export function Modal({
  title,
  onClose,
  dismissible = true,
  children,
  footer,
  describedBy,
  size = 'default'
}: ModalProps): React.JSX.Element {
  const titleId = useId()
  const bodyId = useId()
  const backdropRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    const first = dialog
      ? (dialog.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(dialog)[0])
      : undefined
    const undo = backdropRef.current ? inertOutside(backdropRef.current) : undefined
    ;(first ?? dialog)?.focus()
    return () => {
      undo?.() // inert elements cannot take focus, so lift it first
      if (opener?.isConnected && !(opener as HTMLButtonElement).disabled) opener.focus()
      else document.querySelector<HTMLElement>('main[tabindex="-1"], h1[tabindex="-1"]')?.focus()
    }
  }, [])

  // A control that disables itself while it has focus (Grant, Delete) drops focus to the page,
  // where Tab would escape the dialog. Keep it on the dialog instead.
  useEffect(() => {
    const dialog = dialogRef.current
    const active = document.activeElement
    const lost =
      active === document.body ||
      (active instanceof HTMLElement &&
        dialog?.contains(active) &&
        (active as HTMLButtonElement).disabled)
    if (lost) dialog?.focus()
  })

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') {
      if (e.defaultPrevented) return // an open name list used it
      if (dismissible) {
        e.stopPropagation()
        onClose?.()
      }
      return
    }
    if (e.key !== 'Tab') return
    const dialog = dialogRef.current
    if (!dialog) return
    const items = focusables(dialog)
    if (items.length === 0) {
      e.preventDefault()
      return
    }
    const firstItem = items[0]
    const lastItem = items[items.length - 1]
    const active = document.activeElement
    if (e.shiftKey && (active === firstItem || active === dialog)) {
      e.preventDefault()
      lastItem.focus()
    } else if (!e.shiftKey && active === lastItem) {
      e.preventDefault()
      firstItem.focus()
    }
  }

  return (
    <div
      ref={backdropRef}
      className="fixed inset-0 z-100 flex items-center justify-center bg-[color-mix(in_srgb,var(--color-ink)_45%,transparent)] p-4"
      onMouseDown={(e) => {
        if (dismissible && e.target === e.currentTarget) onClose?.()
      }}
    >
      <div
        ref={dialogRef}
        className={`flex max-h-full flex-col gap-4 overflow-auto rounded-overlay border border-rule bg-panel p-6 text-ink shadow-overlay focus:outline-none ${
          size === 'xwide'
            ? 'w-[min(var(--dialog-width-xwide),100%)]'
            : size === 'wide'
              ? 'w-[min(var(--dialog-width-wide),100%)]'
              : 'w-[min(var(--dialog-width),100%)]'
        }`}
        data-testid="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy ?? bodyId}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="m-0 text-title font-bold">
            {title}
          </h2>
          {dismissible ? (
            <IconButton label="Close" onClick={onClose} data-testid="dialog-close">
              <CloseIcon />
            </IconButton>
          ) : null}
        </div>
        <div id={bodyId} className="text-base leading-ui">
          {children}
        </div>
        {footer ? <div className="flex justify-end gap-2">{footer}</div> : null}
      </div>
    </div>
  )
}
