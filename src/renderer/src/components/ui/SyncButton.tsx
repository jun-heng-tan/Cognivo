import { Button } from './Button'

export interface SyncButtonProps {
  running: boolean
  onSync: () => void
  disabled?: boolean
  /** For example "Last synced 2 min ago". Announced politely. */
  statusText?: string
  /** `ok` colours the status green after a successful run. */
  statusTone?: 'neutral' | 'ok'
}

export function SyncButton({
  running,
  onSync,
  disabled,
  statusText,
  statusTone = 'neutral'
}: SyncButtonProps): React.JSX.Element {
  return (
    <div className="flex flex-col items-end gap-1 max-narrow:items-start">
      <Button
        variant="primary"
        disabled={disabled}
        aria-busy={running}
        onClick={() => {
          if (!running) onSync()
        }}
      >
        <svg
          className={`size-[15px] flex-none ${running ? 'animate-sync' : ''}`}
          viewBox="0 0 16 16"
          aria-hidden="true"
          focusable="false"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
          <path d="M13.5 2.5v3h-3" />
        </svg>
        {running ? 'Syncing…' : 'Sync now'}
      </Button>
      <p
        role="status"
        className={`m-0 min-h-[1.4em] text-xs ${statusTone === 'ok' ? 'text-ok' : 'text-ink-muted'}`}
      >
        {statusText}
      </p>
    </div>
  )
}
