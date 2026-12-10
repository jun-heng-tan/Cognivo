import { useEffect, useId, useRef, useState } from 'react'
import { Button } from './Button'

export interface InlineEditTextProps {
  /** Accessible name of the field, for example "New name for auth". */
  label: string
  initial: string
  maxLength?: number
  /** Shown under the field and linked to it; the text is kept. */
  error?: string | null
  busy?: boolean
  onSave: (value: string) => void
  onCancel: () => void
}

/** A text edited in place. Mounted means editing: Enter or Save saves, Escape or Cancel leaves it as it was. */
export function InlineEditText({
  label,
  initial,
  maxLength,
  error = null,
  busy = false,
  onSave,
  onCancel
}: InlineEditTextProps): React.JSX.Element {
  const errorId = useId()
  const ref = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initial)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  useEffect(() => {
    if (error) ref.current?.focus()
  }, [error])
  return (
    <form
      className="flex flex-wrap items-start gap-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) onSave(value)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || busy) return
        e.stopPropagation()
        onCancel()
      }}
    >
      <div className="flex min-w-[160px] flex-1 flex-col gap-1">
        <input
          ref={ref}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          spellCheck={false}
          maxLength={maxLength}
          className="min-h-(--control-height) w-full rounded-control border border-control-border bg-panel px-3 py-2 text-base text-ink aria-invalid:border-bad"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {error ? (
          <p id={errorId} role="alert" className="m-0 text-xs font-semibold text-bad">
            {error}
          </p>
        ) : null}
      </div>
      <Button type="submit" variant="primary" disabled={busy}>
        Save
      </Button>
      <Button disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
    </form>
  )
}
