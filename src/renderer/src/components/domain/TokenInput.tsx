import { useRef, useState } from 'react'
import {
  NameList,
  NewBadge,
  findName,
  normalizeName,
  useNameMenu,
  type NameOption
} from './name-menu'

export interface TokenInputProps {
  id: string
  values: readonly string[]
  onChange: (values: string[]) => void
  options: readonly NameOption[]
  /** "tag", "task type": used in "Create tag “x”" and "Remove tag x". */
  kind: string
  placeholder?: string
  maxLength?: number
  describedBy?: string
  /** False accepts existing names only; anything else typed is dropped. */
  allowCreate?: boolean
  emptyText?: string
  /** Name of the list of chosen pills. */
  chosenLabel?: string
  /** Name of each pill's remove button. */
  removeLabel?: (name: string) => string
}

/**
 * Several names as removable pills. Enter or a comma adds what is typed (a pasted "a, b" adds both);
 * Backspace in the empty field removes the last pill. Names that do not exist yet are marked "New".
 */
export function TokenInput({
  id,
  values,
  onChange,
  options,
  kind,
  placeholder,
  maxLength = 120,
  describedBy,
  allowCreate = true,
  emptyText = 'No other names yet. Type to create one.',
  chosenLabel = `Chosen ${kind}s`,
  removeLabel = (name) => `Remove ${kind} ${name}`
}: TokenInputProps): React.JSX.Element {
  const [text, setText] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  const add = (raw: string): void => {
    const next = [...values]
    // An existing name can hold a comma (added in Labels): it is one name, not a list.
    for (const part of findName(options, raw) ? [raw] : raw.split(',')) {
      const n = normalizeName(part)
      if (n === '') continue
      const hit = findName(options, n)
      if (!hit && !allowCreate) continue
      const name = hit?.name ?? n
      if (!next.some((v) => v.toLowerCase() === name.toLowerCase())) next.push(name)
    }
    setText('')
    if (next.length !== values.length) onChange(next)
  }
  const menu = useNameMenu({ text, options, taken: values, pick: add, allowCreate })
  const active = menu.open && menu.items.length > 0 ? menu.optionId(menu.active) : undefined

  return (
    <div className="relative">
      <div
        className="flex min-h-(--control-height) flex-wrap items-center gap-1.5 rounded-control border border-control-border bg-panel px-2 py-1.5"
        onClick={(e) => {
          if (e.target === e.currentTarget) inputRef.current?.focus()
        }}
      >
        <ul className="contents" aria-label={chosenLabel}>
          {values.map((v) => {
            const isNew = !findName(options, v)
            return (
              <li
                key={v.toLowerCase()}
                className={`inline-flex items-center gap-1 rounded-pill border py-0.5 pr-1 pl-2.5 text-sm ${
                  isNew
                    ? 'border-dashed border-series-4 bg-violet-soft text-on-violet-soft'
                    : 'border-rule bg-accent-soft text-ink'
                }`}
              >
                {isNew ? <NewBadge /> : null}
                {v}
                <button
                  type="button"
                  aria-label={removeLabel(v)}
                  className="cursor-pointer rounded-pill px-1 text-ink-muted hover:text-ink"
                  onClick={() => {
                    onChange(values.filter((x) => x !== v))
                    inputRef.current?.focus()
                  }}
                >
                  ×
                </button>
              </li>
            )
          })}
        </ul>
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-expanded={menu.open}
          aria-controls={menu.listId}
          aria-autocomplete="list"
          aria-activedescendant={active}
          aria-describedby={describedBy}
          autoComplete="off"
          spellCheck={false}
          maxLength={maxLength}
          placeholder={placeholder}
          value={text}
          className="min-w-[120px] flex-1 border-0 bg-transparent px-1 py-1 text-ink outline-none"
          onFocus={menu.openMenu}
          onChange={(e) => {
            setText(e.target.value)
            menu.openMenu()
          }}
          onPaste={(e) => {
            const pasted = e.clipboardData.getData('text')
            if (!pasted.includes(',')) return
            e.preventDefault()
            add(text + pasted)
          }}
          onKeyDown={(e) => {
            if (e.key === ',') {
              e.preventDefault()
              add(text)
            } else if (e.key === 'Backspace' && text === '' && values.length > 0) {
              onChange(values.slice(0, -1))
            } else {
              menu.onKey(e)
            }
          }}
          onBlur={() => {
            if (normalizeName(text) !== '') add(text)
            menu.close()
          }}
        />
      </div>
      <NameList menu={menu} kind={kind} onPick={add} emptyText={emptyText} />
    </div>
  )
}
