import { useId, useState, type ReactNode } from 'react'
import { Button } from './Button'
import { Modal } from './Modal'

export interface ConfirmDialogProps {
  title: string
  children: ReactNode
  confirmLabel: string
  cancelLabel?: string
  onConfirm: () => void
  onCancel: () => void
  /** Styles the confirm button as a destructive action. */
  destructive?: boolean
  /** The user must type this exact word (for example DELETE) before confirm is enabled. */
  typedConfirmation?: string
  /** Disables both buttons while the action runs. */
  busy?: boolean
}

export function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
  destructive = false,
  typedConfirmation,
  busy = false
}: ConfirmDialogProps): React.JSX.Element {
  const inputId = useId()
  const descId = useId()
  const [typed, setTyped] = useState('')
  const matches = typedConfirmation === undefined || typed === typedConfirmation

  return (
    <Modal
      title={title}
      onClose={onCancel}
      dismissible={!busy}
      describedBy={descId}
      footer={
        <>
          <Button
            onClick={onCancel}
            disabled={busy}
            data-autofocus={destructive && typedConfirmation === undefined ? '' : undefined}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'primary'}
            onClick={onConfirm}
            disabled={!matches || busy}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div id={descId}>{children}</div>
      {typedConfirmation !== undefined ? (
        <div className="mt-3 flex flex-col gap-2">
          <label htmlFor={inputId}>
            Type <strong>{typedConfirmation}</strong> to confirm
          </label>
          <input
            id={inputId}
            className="min-h-(--control-height) rounded-control border border-control-border bg-panel px-3 py-2 text-ink"
            value={typed}
            autoComplete="off"
            data-autofocus=""
            disabled={busy}
            spellCheck={false}
            onChange={(e) => setTyped(e.target.value)}
          />
        </div>
      ) : null}
    </Modal>
  )
}
