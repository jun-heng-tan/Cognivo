// Regenerates the single pre-release migration from schema.ts. Usage: node scripts/db-generate.mjs [outDir]
// With outDir (used by the drift test) it writes there instead of src/main/store/migrations.
import process from 'node:process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = process.argv[2] ? resolve(process.argv[2]) : join(root, 'src/main/store/migrations')
mkdirSync(out, { recursive: true })
for (const f of readdirSync(out)) rmSync(join(out, f), { recursive: true, force: true })

const bin = join(root, 'node_modules/drizzle-kit/bin.cjs')
const r = spawnSync(
  process.execPath,
  [
    bin,
    'generate',
    '--name',
    'init',
    '--dialect',
    'sqlite',
    '--schema',
    join(root, 'src/main/store/schema.ts'),
    '--out',
    out
  ],
  { stdio: 'inherit', cwd: root }
)
process.exit(r.status ?? 1)
