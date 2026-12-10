import { useState } from 'react'
import type { CallRow, CallSort, TurnFilters } from '../../../../../../shared/ipc-contract'
import { NO_TURN_FILTERS } from '../../../../../../shared/turn-filter'
import { SegmentedControl } from '../../../../components/ui/SegmentedControl'
import type { CallFilters, TurnsView } from '../../useSessionsState'
import { CallList } from './CallList'
import { TurnList, type Jump } from './TurnList'

const VIEWS = [
  { value: 'turns', label: 'Turns' },
  { value: 'calls', label: 'Calls' }
] as const satisfies readonly { value: TurnsView; label: string }[]

export interface TurnsState {
  view: TurnsView
  onView: (view: TurnsView) => void
  filters: CallFilters
  onFilters: (filters: CallFilters) => void
  turnFilters: TurnFilters
  onTurnFilters: (filters: TurnFilters) => void
  sort: CallSort
  onSort: (sort: CallSort) => void
}

/** The Turns tab: a Turns | Calls switch over the turn list and the Calls view. */
export function TurnsTab({
  sessionId,
  refreshKey,
  turns
}: {
  sessionId: string
  refreshKey: number
  turns: TurnsState
}): React.JSX.Element {
  const [jump, setJump] = useState<Jump | null>(null)
  // A click on a call shows it inside its turn: every turn filter off so the turn is in the list.
  const open = (call: CallRow): void => {
    turns.onTurnFilters(NO_TURN_FILTERS)
    setJump((j) => ({ turnId: call.turnId, callKey: call.toolUseId, nonce: (j?.nonce ?? 0) + 1 }))
    turns.onView('turns')
  }
  return (
    <div className="flex flex-col gap-4 rounded-panel border border-rule bg-panel p-4">
      <SegmentedControl
        label="View"
        options={VIEWS}
        value={turns.view}
        onChange={(view) => {
          // A jump not finished when the reader leaves the Turns view is dropped, not replayed on return.
          setJump(null)
          turns.onView(view)
        }}
      />
      {turns.view === 'calls' ? (
        <CallList
          sessionId={sessionId}
          refreshKey={refreshKey}
          filters={turns.filters}
          onFilters={turns.onFilters}
          sort={turns.sort}
          onSort={turns.onSort}
          onOpen={open}
        />
      ) : (
        <TurnList
          sessionId={sessionId}
          refreshKey={refreshKey}
          filters={turns.turnFilters}
          onFilters={turns.onTurnFilters}
          jump={jump}
          onJumpDone={() => setJump(null)}
        />
      )}
    </div>
  )
}
