import { useEffect, useState } from 'react'
import { ipc } from './lib/ipc'
import { Shell } from './app/Shell'
import { Recovery } from './features/recovery/Recovery'
import type { BootInfo } from '../../shared/ipc-contract'

export default function App(): React.JSX.Element {
  const [boot, setBoot] = useState<BootInfo | null>(null)

  useEffect(() => {
    // If main cannot even answer, treat it as a database that cannot be opened.
    ipc
      .bootGet()
      .then(setBoot)
      .catch(() => setBoot({ state: 'recovery', code: 'cannot_open' }))
  }, [])

  if (boot === null) {
    return (
      <main>
        <p role="status">Loading</p>
      </main>
    )
  }

  if (boot.state === 'recovery') {
    return (
      <Recovery
        code={boot.code}
        userVersion={boot.userVersion}
        appSchemaVersion={boot.appSchemaVersion}
      />
    )
  }

  return <Shell />
}
