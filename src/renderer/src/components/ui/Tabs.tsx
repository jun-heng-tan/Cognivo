import { useRef, type KeyboardEvent, type ReactNode } from 'react'

export interface TabItem<T extends string> {
  id: T
  label: string
  /** Shown muted after the label. */
  count?: number
}

export interface TabsProps<T extends string> {
  label: string
  tabs: readonly TabItem<T>[]
  value: T
  onChange: (id: T) => void
  /** Prefix for tab and panel ids: `${idBase}-tab-${id}`, `${idBase}-panel-${id}`. */
  idBase: string
}

/** A tab row for views inside one page. Arrow keys, Home and End move between tabs. */
export function Tabs<T extends string>({
  label,
  tabs,
  value,
  onChange,
  idBase
}: TabsProps<T>): React.JSX.Element {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  function onKeyDown(e: KeyboardEvent, index: number): void {
    const last = tabs.length - 1
    const next =
      e.key === 'ArrowRight'
        ? index === last
          ? 0
          : index + 1
        : e.key === 'ArrowLeft'
          ? index === 0
            ? last
            : index - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null
    if (next === null) return
    e.preventDefault()
    onChange(tabs[next]!.id)
    refs.current[next]?.focus()
  }
  return (
    <div role="tablist" aria-label={label} className="mb-4 flex gap-1 border-b border-rule">
      {tabs.map((t, i) => {
        const on = t.id === value
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`${idBase}-tab-${t.id}`}
            aria-controls={`${idBase}-panel-${t.id}`}
            aria-selected={on}
            tabIndex={on ? 0 : -1}
            className={`-mb-px cursor-pointer border-b-3 px-4 py-2 font-semibold ${
              on
                ? 'border-accent text-accent-strong'
                : 'border-transparent text-ink-muted hover:text-ink'
            }`}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
            {t.count !== undefined ? (
              <span className="ml-1.5 text-xs font-normal text-ink-muted">{t.count}</span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}

/** The panel for one tab. Only the selected panel is rendered. */
export function TabPanel({
  idBase,
  id,
  children
}: {
  idBase: string
  id: string
  children: ReactNode
}): React.JSX.Element {
  return (
    <section role="tabpanel" id={`${idBase}-panel-${id}`} aria-labelledby={`${idBase}-tab-${id}`}>
      {children}
    </section>
  )
}
