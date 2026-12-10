import type { LabelKind, LabelOption } from '../../../../../shared/ipc-contract'
import { LABEL_LIMITS } from '../../../../../shared/ipc-contract'
import { Button } from '../../../components/ui/Button'
import { DataTable, type DataTableColumn } from '../../../components/ui/DataTable'
import { InlineEditText } from '../../../components/ui/InlineEditText'
import { formatCount } from '../../../lib/format'
import { KIND_TEXT } from '../../../lib/label-kinds'

export interface LabelTableProps {
  kind: LabelKind
  rows: readonly LabelOption[]
  /** The name being renamed, if any. */
  editing: string | null
  renameError: string | null
  busy: boolean
  /** Starts a rename, or ends it with null. */
  onEdit: (name: string | null) => void
  onRename: (from: string, to: string) => void
  onDelete: (row: LabelOption) => void
}

/** One kind of label: each name, how many sessions use it, and its Rename and Delete. */
export function LabelTable({
  kind,
  rows,
  editing,
  renameError,
  busy,
  onEdit,
  onRename,
  onDelete
}: LabelTableProps): React.JSX.Element {
  const locked = (r: LabelOption): boolean => kind === 'project' && r.sessions > 0
  const columns: DataTableColumn<LabelOption>[] = [
    {
      key: 'name',
      header: 'Name',
      render: (r) =>
        editing === r.name ? (
          <InlineEditText
            label={`New name for ${r.name}`}
            initial={r.name}
            maxLength={LABEL_LIMITS.name}
            error={renameError}
            busy={busy}
            onSave={(to) => onRename(r.name, to)}
            onCancel={() => onEdit(null)}
          />
        ) : (
          <span className="text-sm wrap-anywhere">
            <span>{r.name}</span>
            {r.sessions === 0 ? (
              <span
                title="Kept until you delete it, even with no sessions."
                className="ml-2 rounded-pill border border-dashed border-control-border px-2 text-2xs font-semibold text-ink-muted"
              >
                Unused
              </span>
            ) : null}
          </span>
        )
    },
    {
      key: 'sessions',
      header: 'Sessions',
      numeric: true,
      render: (r) => formatCount(r.sessions)
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (r) =>
        editing === r.name ? null : (
          <div className="flex flex-col gap-1">
            <span className="flex flex-wrap gap-2">
              <Button
                data-rename={r.name}
                aria-label={`Rename ${r.name}`}
                disabled={busy}
                onClick={() => onEdit(r.name)}
              >
                Rename
              </Button>
              <Button
                aria-label={`Delete ${r.name}`}
                disabled={busy || locked(r)}
                onClick={() => onDelete(r)}
              >
                Delete
              </Button>
            </span>
            {locked(r) ? (
              <span className="text-ink-muted">In use. Move its sessions first.</span>
            ) : null}
          </div>
        )
    }
  ]
  return (
    <DataTable
      caption={`${KIND_TEXT[kind].plural} and how many sessions use each`}
      columns={columns}
      rows={rows}
      getRowKey={(r) => r.name}
    />
  )
}
