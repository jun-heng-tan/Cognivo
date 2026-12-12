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
  message: 'Only app/index.ts, ipc/index.ts and logging/main-logger.ts may import electron.'
}
const sqlitePath = {
  name: 'better-sqlite3',
  message: 'Only the main process and its worker use better-sqlite3.'
}
const nodePaths = [...builtinModules, ...builtinModules.map((m) => `node:${m}`)].map((name) => ({
  name,
  message: 'Node built-ins are not available in this layer.'
}))

// The sandboxed preload and the renderer bundle must never load zod: schemas are for main.
const zodTypesOnly = {
  name: 'zod',
  allowTypeImports: true,
  message:
    'zod and the *.schema files are for main only; the preload and renderer may import their types.'
}
const noSchemaFiles = {
  regex: '\\.schema$',
  allowTypeImports: true,
  message:
    'Schemas (*.schema.ts) are for main only; the preload and renderer may import their types.'
}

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

const domainUpward = {
  regex: '^@main/(ipc|app|worker)(/|$)',
  message: 'Domains hold logic only: they must not depend on ipc/, app/ or worker/.'
}
const ipcRepositories = {
  regex: '^@main/store/repositories(/|$)',
  message: 'ipc/ calls domains; repositories are reached from domains (finding 1).'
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
  'src/main/domains/dashboard/dashboard.ts',
  'src/main/domains/dashboard/time.ts',
  'src/main/domains/importer/import.ts',
  'src/main/domains/importer/parser/classify.ts',
  'src/main/ipc/pricing.ts',
  'src/main/ipc/transcript.ts',
  'src/main/domains/retention/index.ts',
  'src/main/domains/sessions/bulk-edit.ts',
  'src/main/domains/sessions/calls.ts',
  'src/main/domains/sessions/detail.ts',
  'src/main/domains/sessions/figures.ts',
  'src/main/domains/sessions/label-names.ts',
  'src/main/domains/sessions/labels.ts',
  'src/main/domains/sessions/queries.ts',
  'src/main/domains/sessions/subagent-descriptions.ts',
  'src/main/domains/sessions/summary.ts',
  'src/main/domains/sessions/turns.ts',
  'src/main/domains/transcript/locate.ts'
]

// ipc/ files that still read from store/repositories directly (finding 2). Remove a file from this
// list once its repository call moves behind a domain function.
const ipcUsesRepositories = [
  'src/main/ipc/dashboard.ts',
  'src/main/ipc/pricing.ts',
  'src/main/ipc/retention.ts'
]

const sqlCall = [
  'CallExpression[callee.property.name=/^(prepare|transaction)$/]',
  // `exec` only counts with a string or template argument, so RegExp#exec is not flagged.
  ":matches(CallExpression[callee.property.name='exec'][arguments.0.type='TemplateLiteral'], CallExpression[callee.property.name='exec'][arguments.0.raw=/^[\"']/])"
].join(', ')

export default tseslint.config(
  { ignores: ['node_modules', 'out', 'dist', 'release', '.claude', 'prototype'] },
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
        paths: [electronPath, sqlitePath, zodTypesOnly, ...nodePaths],
        patterns: [sharedAlias, deepRelative, noMainOrEngine, noSchemaFiles]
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
    files: ['src/preload/**/*.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [zodTypesOnly],
        patterns: [sharedAlias, noSchemaFiles]
      })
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
        paths: [electronPath, sqlitePath, zodTypesOnly, ...nodePaths],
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
    // Only the schema files may load zod, so contract/index.ts and the slices stay safe for the preload.
    files: ['src/shared/**/*.schema.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath, sqlitePath, ...nodePaths],
        patterns: [noRendererOrMain]
      })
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
    ignores: [
      'src/main/app/index.ts',
      'src/main/ipc/index.ts',
      'src/main/logging/main-logger.ts',
      'src/main/domains/**'
    ],
    rules: { 'no-restricted-imports': zone({ paths: [electronPath], patterns: [sharedAlias] }) }
  },
  {
    files: ['src/main/domains/**/*.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath],
        patterns: [sharedAlias, domainUpward]
      })
    }
  },
  {
    files: ['src/main/ipc/*.ts'],
    ignores: ['src/main/ipc/index.ts', 'src/main/ipc/guard.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath],
        patterns: [sharedAlias, ipcSibling, ipcRepositories]
      })
    }
  },
  {
    files: ipcUsesRepositories,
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
