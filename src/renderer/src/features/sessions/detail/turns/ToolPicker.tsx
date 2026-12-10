import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Chip } from '../../../../components/ui/Chip'

/** The Tool chip and its checkbox popover: calls to any of the ticked tools. */
export function ToolPicker({
  label,
  heading,
  tools,
  picked,
  onChange,
  selected = picked.length > 0,
  extra
}: {
  /** The chip's text; the number of ticked tools and ▾ follow it. */
  label: string
  /** The line above the tool list. */
  heading: string
  tools: { tool: string; calls: number }[]
  picked: string[]
  onChange: (tools: string[]) => void
  /** Whether the chip shows as on; defaults to "some tool is ticked". */
  selected?: boolean
  /** Rows above the heading, for example an "Any tool call" checkbox. */
  extra?: ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const chip = useRef<HTMLButtonElement>(null)
  const wrap = useRef<HTMLDivElement>(null)
  const panelId = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setOpen(false)
      chip.current?.focus()
    }
    const onDown = (e: MouseEvent): void => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('mousedown', onDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('mousedown', onDown)
    }
  }, [open])

  return (
    <div ref={wrap} className="relative">
      <Chip
        ref={chip}
        selected={selected}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
        {picked.length > 0 ? ` (${picked.length})` : ''} ▾
      </Chip>
      {open ? (
        <div
          id={panelId}
          role="dialog"
          aria-label="Tools"
          className="absolute top-[calc(100%+8px)] left-0 z-30 max-h-72 w-64 overflow-y-auto rounded-panel border border-rule bg-panel p-2 shadow-overlay"
        >
          {extra}
          <p className="m-0 px-2 pb-1.5 text-xs text-ink-muted">{heading}</p>
          {tools.length === 0 ? (
            <p className="m-0 px-2 text-sm text-ink-muted">No tool calls in this session.</p>
          ) : (
            tools.map((t) => (
              <label
                key={t.tool}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-small px-2 py-1 text-sm hover:bg-accent-soft"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={picked.includes(t.tool)}
                    onChange={() =>
                      onChange(
                        picked.includes(t.tool)
                          ? picked.filter((x) => x !== t.tool)
                          : [...picked, t.tool]
                      )
                    }
                  />
                  <span className="truncate">{t.tool}</span>
                </span>
                <span className="text-xs text-ink-muted tabular-nums">{t.calls}</span>
              </label>
            ))
          )}
        </div>
      ) : null}
    </div>
  )
}
