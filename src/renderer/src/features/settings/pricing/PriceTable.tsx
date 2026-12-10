import type { PricingRow } from '../../../../../shared/ipc-contract'
import { Button } from '../../../components/ui/Button'
import { DataTable, type DataTableColumn } from '../../../components/ui/DataTable'
import { RATE_FIELDS, formatRate } from './rates'

export interface PriceTableProps {
  rows: readonly PricingRow[]
  onEdit: (row: PricingRow) => void
  onReset: (row: PricingRow) => void
  busyModelId: string | null
}

export function PriceTable({
  rows,
  onEdit,
  onReset,
  busyModelId
}: PriceTableProps): React.JSX.Element {
  const columns: DataTableColumn<PricingRow>[] = [
    {
      key: 'model',
      header: 'Model',
      render: (r) => (
        <>
          <b>{r.label}</b>
          <br />
          <code className="wrap-anywhere text-ink-muted">{r.modelId}</code>
        </>
      )
    },
    ...RATE_FIELDS.map((f): DataTableColumn<PricingRow> => ({
      key: f.key,
      header: `${f.label}, $/MTok`,
      numeric: true,
      render: (r) => {
        const custom = r.custom?.[f.key] !== undefined
        const def = r.defaults?.[f.key]
        return (
          <>
            {formatRate(r.effective[f.key])}
            <br />
            <span className={custom ? 'font-semibold text-accent-strong' : 'text-ink-muted'}>
              {custom ? 'Custom' : 'Default'}
            </span>
            {custom && def !== undefined ? (
              <span className="text-ink-muted"> (default {formatRate(def)})</span>
            ) : null}
          </>
        )
      }
    })),
    {
      key: 'actions',
      header: 'Actions',
      render: (r) => {
        const hasCustom = r.custom !== null && Object.keys(r.custom).length > 0
        return (
          <span className="flex flex-wrap gap-2">
            <Button onClick={() => onEdit(r)}>
              Edit<span className="sr-only"> {r.label}</span>
            </Button>
            {hasCustom ? (
              <Button disabled={busyModelId === r.modelId} onClick={() => onReset(r)}>
                Reset<span className="sr-only"> {r.label}</span>
              </Button>
            ) : null}
          </span>
        )
      }
    }
  ]
  return (
    <DataTable caption="Claude prices" columns={columns} rows={rows} getRowKey={(r) => r.modelId} />
  )
}
