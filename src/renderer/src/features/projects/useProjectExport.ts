import { useCallback, useRef, useState } from 'react'
import type { ProjectExportRequest } from '@shared/ipc-contract'
import type { ToastMessage } from '../../components/ui/Toast'
import { ipc } from '../../data/ipc'

export interface ProjectExportState {
  exporting: boolean
  /** Saved or cancelled; shown in a Toast. */
  toast: ToastMessage | null
  dismissToast: () => void
  /** True after the export failed; shown inline (errors do not use toasts). */
  failed: boolean
  run: (request: ProjectExportRequest) => void
}

export interface ProjectExportOptions {
  /** The toast title after a save, for example "Exported projects". */
  savedTitle: string
  onNoConsent?: () => void
  /** Main answered not_found (detail only): the project was renamed or deleted. */
  onNotFound?: () => void
}

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

/** Runs the CSV export in main (PD14): main builds the file and opens the save dialog. */
export function useProjectExport({
  savedTitle,
  onNoConsent,
  onNotFound
}: ProjectExportOptions): ProjectExportState {
  const [exporting, setExporting] = useState(false)
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const [failed, setFailed] = useState(false)
  const busy = useRef(false)

  const run = useCallback(
    (request: ProjectExportRequest): void => {
      if (busy.current) return
      busy.current = true
      setExporting(true)
      setFailed(false)
      ipc.projects
        .export(request)
        .then((r) => {
          if (r.ok && r.status === 'saved')
            setToast({ title: savedTitle, detail: `Saved as ${baseName(r.path)}` })
          else if (r.ok) setToast({ title: 'Export cancelled', detail: 'No file was saved.' })
          else if (r.error === 'not_found') onNotFound?.()
          else onNoConsent?.()
        })
        .catch(() => setFailed(true))
        .finally(() => {
          busy.current = false
          setExporting(false)
        })
    },
    [savedTitle, onNoConsent, onNotFound]
  )

  const dismissToast = useCallback(() => setToast(null), [])
  return { exporting, toast, dismissToast, failed, run }
}
