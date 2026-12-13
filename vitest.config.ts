import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

const shared = resolve(__dirname, 'src/shared')
const main = resolve(__dirname, 'src/main')
const engine = resolve(__dirname, 'src/analysis-engine')
const renderer = resolve(__dirname, 'src/renderer/src')

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: { '@main': main, '@engine': engine, '@shared': shared } },
        test: {
          name: 'backend',
          include: ['tests/backend/**/*.test.ts', 'tests/shared/**/*.test.ts'],
          environment: 'node'
        }
      },
      {
        resolve: { alias: { '@renderer': renderer, '@shared': shared } },
        test: {
          name: 'frontend',
          include: ['tests/frontend/**/*.test.{ts,tsx}'],
          environment: 'jsdom'
        }
      }
    ]
  }
})
