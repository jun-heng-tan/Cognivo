import { useId } from 'react'
import { Button } from '@renderer/components/ui/Button'

export interface SourcePathFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  /** Opens the folder picker in main. */
  onBrowse: () => void
  /** Shown while the field is empty, for example the default path. */
  placeholder?: string
  disabled?: boolean
  /** Extra line under the field, for example the default source hint. */
  hint?: React.ReactNode
}

/** A path input with Browse. Shared by setup and Add source. The folder is checked when the user confirms, not here. */
export function SourcePathField({
  label,
  value,
  onChange,
  onBrowse,
  placeholder,
  disabled = false,
  hint
}: SourcePathFieldProps): React.JSX.Element {
  const id = useId()
  const hintId = `${id}-hint`

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-semibold text-ink-muted">
        {label}
      </label>
      <div className="flex flex-wrap gap-3">
        <input
          id={id}
          className="min-h-(--control-height) min-w-[12rem] flex-1 rounded-control border border-control-border bg-panel px-3 py-2 text-ink"
          type="text"
          value={value}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          aria-describedby={hint ? hintId : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button onClick={onBrowse} disabled={disabled}>
          Browse…
        </Button>
      </div>
      {hint ? (
        <p id={hintId} className="m-0 text-sm text-ink-muted">
          {hint}
        </p>
      ) : null}
    </div>
  )
}
