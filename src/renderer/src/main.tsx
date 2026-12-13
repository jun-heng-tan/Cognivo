import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource/inter/400.css'
import '@fontsource/inter/500.css'
import '@fontsource/inter/600.css'
import '@fontsource/inter/700.css'
import App from './App'
import { ipc } from './data/ipc'
import './styles/index.css'

const CODE = /^[A-Za-z0-9_.:-]{1,64}$/

/** Reports only the error's name (never its message) through the narrow log channel. */
function report(event: string, thrown: unknown): void {
  try {
    const n = (thrown as { name?: unknown } | null)?.name
    const name = typeof n === 'string' && CODE.test(n) ? n : 'Error'
    void ipc.logWrite({ level: 'error', event, fields: { name } }).catch(() => {})
  } catch {
    /* logging must never throw */
  }
}
window.addEventListener('error', (e) => report('renderer.error', e.error))
window.addEventListener('unhandledrejection', (e) =>
  report('renderer.unhandled_rejection', e.reason)
)

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>
)
