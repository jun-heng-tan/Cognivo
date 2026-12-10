import { useState } from 'react'
import {
  NameList,
  NewBadge,
  findName,
  normalizeName,
  useNameMenu,
  type NameOption
} from './name-menu'

export interface ComboboxProps {
  id: string
  /** The chosen name ('' for none). */
  value: string
  onChange: (value: string) => void
  options: readonly NameOption[]
  /** "project", "task": used in "Create project “x”". */
  kind: string
  placeholder?: string
  maxLength?: number
  invalid?: boolean
  describedBy?: string
}

/**
 * One name, picked from existing ones or typed to create. Typing filters the list; Enter picks the
 * highlighted row (or the typed text); leaving the field keeps what was typed. A name that does not
 * exist yet shows "New" until it is saved.
 */
export function Combobox({
  id,
  value,
  onChange,
  options,
  kind,
  placeholder,
  maxLength = 120,
  invalid = false,
  describedBy
}: ComboboxProps): React.JSX.Element {
  // What is typed, while the field has focus; otherwise the value shows.
  const [draft, setDraft] = useState<string | null>(null)
  const text = draft ?? value
  const commit = (name: string): void => {
    const n = normalizeName(name)
    onChange(findName(options, n)?.name ?? n)
    setDraft(null)
  }
  // Unchanged text lists every name; typing filters.
  const filter = draft !== null && draft !== value ? draft : ''
  const menu = useNameMenu({ text: filter, options, taken: [], pick: commit })
  const isNew = normalizeName(text) !== '' && !findName(options, text)
  const active = menu.open && menu.items.length > 0 ? menu.optionId(menu.active) : undefined

  return (
    <div className="relative flex items-center gap-2">
      <input
        id={id}
        role="combobox"
        aria-expanded={menu.open}
        aria-controls={menu.listId}
        aria-autocomplete="list"
        aria-activedescendant={active}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        spellCheck={false}
        maxLength={maxLength}
        placeholder={placeholder}
        value={text}
        className="min-h-(--control-height) w-full min-w-0 rounded-control border border-control-border bg-panel px-3 py-2 text-ink aria-invalid:border-bad"
        onFocus={() => {
          setDraft(value)
          menu.openMenu()
        }}
        onChange={(e) => {
          setDraft(e.target.value)
          menu.openMenu()
        }}
        onKeyDown={(e) => {
          menu.onKey(e)
        }}
        onBlur={() => {
          if (draft !== null && normalizeName(draft) !== normalizeName(value)) commit(draft)
          else setDraft(null)
          menu.close()
        }}
      />
      {isNew ? <NewBadge /> : null}
      <NameList
        menu={menu}
        kind={kind}
        onPick={commit}
        emptyText="No other names yet. Type to create one."
      />
    </div>
  )
}
