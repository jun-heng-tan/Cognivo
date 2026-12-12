// Test helper: bundles the real import worker (with its migrations) to a temp dir, like electron-vite does.
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { build } from 'vite'

export async function buildImportWorker(): Promise<{ path: string; dir: string }> {
  // Inside the repo so the bundle's require('better-sqlite3') resolves.
  const base = resolve(__dirname, '../../node_modules/.cache')
  mkdirSync(base, { recursive: true })
  const dir = mkdtempSync(join(base, 'worker-build-'))
  await build({
    configFile: false,
    logLevel: 'silent',
    root: resolve(__dirname, '../..'),
    resolve: {
      alias: {
        '@main': resolve(__dirname, '../../src/main'),
        '@engine': resolve(__dirname, '../../src/analysis-engine'),
        '@shared': resolve(__dirname, '../../src/shared')
      }
    },
    build: {
      ssr: resolve(__dirname, '../../src/main/worker/import-worker.ts'),
      outDir: dir,
      emptyOutDir: false,
      minify: false,
      rollupOptions: {
        external: ['better-sqlite3', /^node:/],
        output: { format: 'cjs', entryFileNames: 'import-worker.js' }
      }
    },
    ssr: { noExternal: true, external: ['better-sqlite3'] }
  })
  return { path: join(dir, 'import-worker.js'), dir }
}
