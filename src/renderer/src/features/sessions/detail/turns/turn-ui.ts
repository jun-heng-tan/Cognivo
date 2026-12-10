import { createContext, useContext } from 'react'

/** What every entry in an open turn needs: the Find text, the call to outline and the toggles that survive scrolling. */
export interface TurnUi {
  query: string
  /** The call key outlined after a jump from the Calls view. */
  hit: string | null
  /** Keys of the things the reader opened (Show more lines, a subagent's entries, a thought). */
  open: ReadonlySet<string>
  toggle: (key: string) => void
}

export const TurnUiContext = createContext<TurnUi>({
  query: '',
  hit: null,
  open: new Set(),
  toggle: () => {}
})

export const useTurnUi = (): TurnUi => useContext(TurnUiContext)
