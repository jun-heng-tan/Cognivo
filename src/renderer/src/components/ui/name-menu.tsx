// Shared by Combobox and TokenInput: an autocomplete list of existing names plus a "Create …" row.
// Names match ignoring case and runs of whitespace; picking a match keeps the existing spelling.
import { useId, useState, type KeyboardEvent } from 'react'

export interface NameOption {
  name: string
  /** Shown on the right of the row, for example "3 sessions". */
  detail?: string
}

/** Collapses whitespace and trims, as main does before saving. */
export const normalizeName = (s: string): string => s.trim().replace(/\s+/g, ' ')

/** The existing option matching `name` ignoring case, if any. */
export function findName(options: readonly NameOption[], name: string): NameOption | undefined {
  const n = normalizeName(name).toLowerCase()
  return n === '' ? undefined : options.find((o) => o.name.toLowerCase() === n)
}

interface Item {
  name: string
  detail?: string
  create?: boolean
}

export interface NameMenu {
  listId: string
  open: boolean
  items: Item[]
  active: number
  openMenu: () => void
  close: () => void
  /** Handles arrows, Enter and Escape. Returns true when it used the key. */
  onKey: (e: KeyboardEvent<HTMLInputElement>) => boolean
  optionId: (i: number) => string
}

/**
 * Menu state for one input. `taken` names are left out (already chosen). `pick` gets the chosen
 * name: the option's spelling, or the typed text for a new one.
 */
export function useNameMenu({
  text,
  options,
  taken,
  pick,
  allowCreate = true
}: {
  text: string
  options: readonly NameOption[]
  taken: readonly string[]
  pick: (name: string) => void
  /** False offers existing names only. */
  allowCreate?: boolean
}): NameMenu {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [navigated, setNavigated] = useState(false)

  const typed = normalizeName(text)
  const q = typed.toLowerCase()
  const isTaken = (n: string): boolean => taken.some((t) => t.toLowerCase() === n.toLowerCase())
  const items: Item[] = options.filter(
    (o) => !isTaken(o.name) && (q === '' || o.name.toLowerCase().includes(q))
  )
  if (allowCreate && typed !== '' && !findName(options, typed) && !isTaken(typed))
    items.push({ name: typed, create: true })
  const current = Math.min(active, Math.max(items.length - 1, 0))

  const close = (): void => {
    setOpen(false)
    setNavigated(false)
  }
  return {
    listId,
    open,
    items,
    active: current,
    openMenu: () => setOpen(true),
    close,
    optionId: (i) => `${listId}-${i}`,
    onKey: (e) => {
      switch (e.key) {
        case 'ArrowDown':
          setOpen(true)
          setNavigated(true)
          setActive(Math.min(current + 1, items.length - 1))
          break
        case 'ArrowUp':
          setNavigated(true)
          setActive(Math.max(current - 1, 0))
          break
        case 'Escape':
          if (!open) return false
          close()
          break
        case 'Enter': {
          const item = items[current]
          if (navigated && open && item) pick(item.name)
          else if (typed !== '') pick(findName(options, typed)?.name ?? typed)
          else return false
          setActive(0)
          close()
          break
        }
        default:
          setActive(0)
          setNavigated(false)
          return false
      }
      e.preventDefault()
      return true
    }
  }
}

/** The dropdown list. Rows use mousedown so the input keeps focus. */
export function NameList({
  menu,
  kind,
  onPick,
  emptyText
}: {
  menu: NameMenu
  /** "project", "tag", …: used in "Create tag “x”". */
  kind: string
  onPick: (name: string) => void
  emptyText: string
}): React.JSX.Element | null {
  if (!menu.open) return null
  return (
    <ul
      id={menu.listId}
      role="listbox"
      aria-label={`${kind} names`}
      className="absolute top-full right-0 left-0 z-20 m-0 mt-1 max-h-60 list-none overflow-y-auto rounded-control border border-rule bg-panel p-1 shadow-overlay"
    >
      {menu.items.length === 0 ? (
        <li className="px-2.5 py-2 text-sm text-ink-muted">{emptyText}</li>
      ) : (
        menu.items.map((it, i) => (
          <li
            key={`${it.create ? '+' : ''}${it.name}`}
            id={menu.optionId(i)}
            role="option"
            aria-selected={i === menu.active}
            className={`flex cursor-pointer items-baseline justify-between gap-3 rounded-small px-2.5 py-1.5 text-sm ${
              i === menu.active ? 'bg-accent-soft' : ''
            }`}
            onMouseDown={(e) => {
              e.preventDefault()
              onPick(it.name)
              menu.close()
            }}
          >
            <span className={it.create ? 'text-on-violet-soft' : ''}>
              {it.create ? `Create ${kind} “${it.name}”` : it.name}
            </span>
            <span className="shrink-0 text-xs text-ink-muted">
              {it.create ? 'new' : (it.detail ?? '')}
            </span>
          </li>
        ))
      )}
    </ul>
  )
}

/** The dashed "New" marker for a name that is created on Update. */
export function NewBadge(): React.JSX.Element {
  return (
    <span
      title="Will be created when you update"
      className="shrink-0 rounded-small border border-dashed border-series-4 bg-violet-soft px-1.5 text-2xs font-semibold text-on-violet-soft"
    >
      New
    </span>
  )
}
