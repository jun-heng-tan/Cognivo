import type { DetectedModel, PricingRow } from '../../../../../shared/ipc-contract'
import { Button } from '../../../components/ui/Button'
import { DataTable } from '../../../components/ui/DataTable'
import { formatCount } from '../../../lib/format'

export interface DetectedModelsProps {
  detected: readonly DetectedModel[]
  models: readonly PricingRow[]
  onSetPrice: (m: DetectedModel) => void
}

export function DetectedModels({
  detected,
  models,
  onSetPrice
}: DetectedModelsProps): React.JSX.Element | null {
  if (detected.length === 0) return null
  const name = (id: string | null): string =>
    models.find((m) => m.modelId === id)?.label ?? id ?? 'default'
  return (
    <div className="mt-4 flex flex-col gap-2">
      <h3 className="m-0 text-md font-bold">Detected models</h3>
      <p className="m-0 text-sm text-ink-muted">
        These models appear in your history but have no exact price.
      </p>
      <DataTable
        caption="Detected models"
        rows={detected}
        getRowKey={(m) => m.modelId}
        columns={[
          {
            key: 'model',
            header: 'Model',
            render: (m) => <code className="wrap-anywhere">{m.modelId}</code>
          },
          {
            key: 'state',
            header: 'Status',
            render: (m) =>
              m.state === 'unpriced'
                ? 'Unpriced: usage from this model has no cost'
                : `Using ${name(m.fallbackModelId)} prices`
          },
          {
            key: 'requests',
            header: 'Requests',
            numeric: true,
            render: (m) => formatCount(m.requestCount)
          },
          {
            key: 'actions',
            header: 'Actions',
            render: (m) => (
              <Button onClick={() => onSetPrice(m)}>
                Set price<span className="sr-only"> for {m.modelId}</span>
              </Button>
            )
          }
        ]}
      />
    </div>
  )
}
