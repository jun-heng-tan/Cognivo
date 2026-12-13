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
  message: 'ipc/ calls domains; repositories are reached from domains (finding 2).'
}

const domainInternals = {
  regex: '^@main/domains/(?!importer/parser$)[\\w-]+/',
  message: 'Import a domain through its index.ts (finding 10).'
}

const zone = ({ paths = [], patterns = [] }) => ['error', { paths, patterns }]

// Domains depend downward only (finding 4): store/, common/, @shared, and the few folders each one
// is listed to use. Shared pure helpers live in main/common/; shared range logic in domains/period/.
const sidewaysForbidden = {
  analysis: [
    'dashboard',
    'importer',
    'period',
    'projects',
    'retention',
    'sessions',
    'settings',
    'transcript'
  ],
  diagnostics: [],
  dashboard: ['transcript', 'retention', 'importer', 'sessions'],
  importer: ['dashboard', 'retention', 'sessions', 'projects', 'transcript', 'period'],
  pricing: [],
  period: ['dashboard', 'projects', 'sessions', 'transcript', 'retention', 'importer'],
  projects: ['dashboard', 'transcript', 'retention', 'importer'],
  retention: ['dashboard', 'sessions', 'projects', 'transcript', 'importer', 'period'],
  sessions: ['dashboard', 'projects', 'transcript', 'period'],
  sources: [],
  settings: ['dashboard', 'transcript', 'sessions', 'projects', 'retention', 'importer', 'period'],
  transcript: ['dashboard', 'projects', 'retention', 'period']
}
const sidewaysZone = (folder, names) => ({
  files: [`src/main/domains/${folder}/**/*.ts`],
  rules: {
    'no-restricted-imports': zone({
      paths: [electronPath],
      patterns: [
        sharedAlias,
        domainUpward,
        ...(names.length
          ? [
              {
                regex: `^@main/domains/(${names.join('|')})(/|$)`,
                message: `domains/${folder} must not import ${names.join(', ')}. Share pure helpers through main/common/ or domains/period/ (finding 4).`
              }
            ]
          : []),
        {
          regex: `^@main/domains/(?!${folder}(/|$))(?!importer/parser$)[\\w-]+/`,
          message: 'Import a domain through its index.ts (finding 10).'
        }
      ]
    })
  }
})
const noMainLayers = {
  regex: '^@main/(store|domains|ipc|app|worker)(/|$)',
  message: 'main/common/ holds pure helpers: it must not depend on other main layers.'
}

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
        paths: [electronPath, sqlitePath, ...nodePaths],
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
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath],
        patterns: [sharedAlias, domainInternals]
      })
    }
  },
  {
    // The allowlisted electron importers keep the electron path open but still go through barrels.
    files: ['src/main/app/index.ts', 'src/main/ipc/index.ts'],
    rules: { 'no-restricted-imports': zone({ patterns: [sharedAlias, domainInternals] }) }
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
  ...Object.entries(sidewaysForbidden).map(([folder, names]) => sidewaysZone(folder, names)),
  {
    files: ['src/main/common/**/*.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath],
        patterns: [sharedAlias, noMainLayers]
      })
    }
  },
  {
    files: ['src/main/ipc/*.ts'],
    ignores: ['src/main/ipc/index.ts', 'src/main/ipc/guard.ts'],
    rules: {
      'no-restricted-imports': zone({
        paths: [electronPath],
        patterns: [sharedAlias, ipcSibling, ipcRepositories, domainInternals]
      })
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
  prettier
)
