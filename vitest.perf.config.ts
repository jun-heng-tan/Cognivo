import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  resolve: {
    alias: {
      '@main': resolve(__dirname, 'src/main'),
      '@engine': resolve(__dirname, 'src/analysis-engine'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  test: { include: ['tests/perf/**/*.perf.ts'], environment: 'node' }
})
