import { builtinModules } from 'node:module'
import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
import prettier from 'eslint-config-prettier'

// Architectural boundaries (docs/review/Architecture_Review_2026-12-10.md, finding 5).
// When several blocks match a file, the last block's `no-restricted-imports` options replace
// the earlier ones, so every zone below lists its complete set of paths and patterns.

const sharedAlias = {
  regex: '^(\\.\\./)+shared(/|$)',
  message: "Import shared code through the '@shared/...' alias."
}
const deepRelative = {
  regex: '^(\\.\\./){3,}',
  message: "Use the '@renderer/...' alias for imports that climb three or more levels."
}

const electronPath = {
  name: 'electron',
  message: 'Only main/index.ts, ipc/index.ts and logging/main-logger.ts may import electron.'
}
const sqlitePath = {
  name: 'better-sqlite3',
  message: 'Only the main process and its worker use better-sqlite3.'
}
const nodePaths = [...builtinModules, ...builtinModules.map((m) => `node:${m}`)].map((name) => ({
  name,
  message: 'Node built-ins are not available in this layer.'
}))

const noMainOrEngine = {
  regex: '^(@main|@analysis-engine)(/|$)|^(\\.\\./)+(main|analysis-engine|preload)(/|$)',
  message: 'The renderer talks to main only through window.api (lib/ipc.ts).'
}
const noRendererOrMain = {
  regex: '^(@main|@renderer)(/|$)|^(\\.\\./)+(main|renderer|preload|analysis-engine)(/|$)',
  message: 'This layer must not depend on the main process or the renderer.'
}
const ipcSibling = {
  regex: '^\\./(?!guard$)',
  message: "IPC handlers must not import each other. Share through './guard' or a domain module."
}

const zone = ({ paths = [], patterns = [] }) => ['error', { paths, patterns }]

// Files that still run SQL outside store/ (finding 1). Remove a file from this list when its
// queries move to store/repositories/; the SQL rule then guards it.
const sqlOutsideStore = [
  'src/analysis-engine/price-messages.ts',
  'src/analysis-engine/recompute-stale.ts',
  'src/analysis-engine/reprice.ts',
  'src/analysis-engine/session-metrics.ts',
  'src/analysis-engine/usage-rollup.ts',
  'src/main/dashboard/dashboard.ts',
  'src/main/dashboard/time.ts',
  'src/main/importer/import.ts',
  'src/main/importer/parser/classify.ts',
  'src/main/ipc/pricing.ts',
  'src/main/ipc/transcript.ts',
  'src/main/retention/index.ts',
  'src/main/sessions/bulk-edit.ts',
  'src/main/sessions/calls.ts',
  'src/main/sessions/detail.ts',
  'src/main/sessions/figures.ts',
  'src/main/sessions/label-names.ts',
  'src/main/sessions/labels.ts',
  'src/main/sessions/queries.ts',
  'src/main/sessions/subagent-descriptions.ts',
  'src/main/sessions/summary.ts',
  'src/main/sessions/turns.ts',
  'src/main/transcript/locate.ts'
]

const sqlCall = [
  'CallExpression[callee.property.name=/^(prepare|transaction)$/]',
  // `exec` only counts with a string or template argument, so RegExp#exec is not flagged.
  ":matches(CallExpression[callee.property.name='exec'][arguments.0.type='TemplateLiteral'], CallExpression[callee.property.name='exec'][arguments.0.raw=/^[\"']/])"
].join(', ')

export default tseslint.config(
  { ignores: ['node_modules', 'out', 'dist', 'release', '.claude'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/renderer/**/*.{ts,tsx}', 'tests/frontend/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/shared/**'],
    rules: { 'no-restricted-imports': zone({ patterns: [sharedAlias] }) }
  },
  {
    files: ['src/renderer/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath, sqlitePath, ...nodePaths],
        patterns: [sharedAlias, deepRelative, noMainOrEngine]
      }),
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'api',
          message: "Reach window.api only through 'ipc' in lib/ipc.ts."
        }
      ]
    }
  },
  {
    files: ['src/renderer/src/lib/ipc.ts'],
    rules: { 'no-restricted-properties': 'off' }
  },
  {
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath, sqlitePath, ...nodePaths],
        patterns: [noRendererOrMain]
      }),
      'no-restricted-globals': [
        'error',
        ...['process', 'Buffer', '__dirname', '__filename', 'require'].map((name) => ({
          name,
          message: 'src/shared runs in both main and renderer; keep it free of Node globals.'
        }))
      ]
    }
  },
  {
    files: ['src/analysis-engine/**/*.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [
          electronPath,
          {
            ...sqlitePath,
            allowTypeImports: true,
            message: 'The engine may only import types from better-sqlite3.'
          },
          ...nodePaths
        ],
        patterns: [sharedAlias, noRendererOrMain]
      })
    }
  },
  {
    files: ['src/main/**/*.ts'],
    ignores: ['src/main/index.ts', 'src/main/ipc/index.ts', 'src/main/logging/main-logger.ts'],
    rules: { 'no-restricted-imports': zone({ paths: [electronPath], patterns: [sharedAlias] }) }
  },
  {
    files: ['src/main/ipc/*.ts'],
    ignores: ['src/main/ipc/index.ts', 'src/main/ipc/guard.ts'],
    rules: {
      'no-restricted-imports': zone({ paths: [electronPath], patterns: [sharedAlias, ipcSibling] })
    }
  },
  {
    files: ['src/main/**/*.ts', 'src/analysis-engine/**/*.ts'],
    ignores: ['src/main/store/**'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: sqlCall,
          message: 'SQL belongs in src/main/store/ (repositories). Call a store function instead.'
        }
      ]
    }
  },
  {
    files: sqlOutsideStore,
    rules: { 'no-restricted-syntax': 'off' }
  },
  prettier
)
