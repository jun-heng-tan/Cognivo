import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

const shared = resolve(__dirname, 'src/shared')
const main = resolve(__dirname, 'src/main')
const renderer = resolve(__dirname, 'src/renderer/src')

export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: { '@main': main, '@shared': shared } },
        test: {
          name: 'backend',
          include: ['tests/backend/**/*.test.ts'],
          environment: 'node'
        }
      },
      {
        resolve: { alias: { '@renderer': renderer, '@shared': shared } },
        test: {
          name: 'frontend',
          include: ['tests/frontend/**/*.test.tsx'],
          environment: 'jsdom'
        }
      }
    ]
  }
})
