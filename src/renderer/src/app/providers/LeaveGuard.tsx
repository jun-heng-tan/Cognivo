// Blocks leaving a page with unsaved edits (spec §7, plan D8 and D14). One page at a time registers
// its edits; every navigation asks requestLeave first. Main asks too, for a window close or a quit.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { ipc } from '../../data/ipc'

interface Registration {
  dirty: boolean
  discard: () => void
  message: string
}

const DEFAULT_MESSAGE = 'You have unsaved edits on this session.'

interface LeaveGuardApi {
  /** Runs `proceed` at once, or after "Discard and leave" when edits are unsaved. */
  requestLeave: (proceed: () => void) => void
  register: (r: Registration | null) => void
}

const LeaveGuardContext = createContext<LeaveGuardApi>({
  requestLeave: (proceed) => proceed(),
  register: () => undefined
})

export function LeaveGuardProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const current = useRef<Registration | null>(null)
  const [pending, setPending] = useState<{ proceed: () => void; message: string } | null>(null)

  const requestLeave = useCallback((proceed: () => void) => {
    if (current.current?.dirty) setPending({ proceed, message: current.current.message })
    else proceed()
  }, [])
  const register = useCallback((r: Registration | null) => {
    current.current = r
  }, [])

  // Main held back a close or quit: ask here, then let main finish it.
  useEffect(
    () =>
      ipc.leaveGuard.onLeaveRequested(() =>
        requestLeave(() => void ipc.leaveGuard.confirm().catch(() => undefined))
      ),
    [requestLeave]
  )

  const api = useMemo(() => ({ requestLeave, register }), [requestLeave, register])
  return (
    <LeaveGuardContext.Provider value={api}>
      {children}
      {pending ? (
        <ConfirmDialog
          title="Leave without updating?"
          cancelLabel="Keep editing"
          confirmLabel="Discard and leave"
          destructive
          onCancel={() => setPending(null)}
          onConfirm={() => {
            current.current?.discard()
            setPending(null)
            pending.proceed()
          }}
        >
          <p className="m-0">{pending.message} Leaving now loses them.</p>
        </ConfirmDialog>
      ) : null}
    </LeaveGuardContext.Provider>
  )
}

export function useLeaveGuard(): Pick<LeaveGuardApi, 'requestLeave'> {
  return { requestLeave: useContext(LeaveGuardContext).requestLeave }
}

/** Registers a page's unsaved edits for as long as it is mounted, and tells main about them. */
export function useUnsavedGuard(
  dirty: boolean,
  discard: () => void,
  message = DEFAULT_MESSAGE
): void {
  const { register } = useContext(LeaveGuardContext)
  const discardRef = useRef(discard)
  useEffect(() => {
    discardRef.current = discard
  })
  useEffect(() => {
    register({ dirty, discard: () => discardRef.current(), message })
    void ipc.leaveGuard.setUnsaved(dirty).catch(() => undefined)
  }, [dirty, register, message])
  useEffect(
    () => () => {
      register(null)
      void ipc.leaveGuard.setUnsaved(false).catch(() => undefined)
    },
    [register]
  )
}
