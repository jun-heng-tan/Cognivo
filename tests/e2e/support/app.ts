import { expect, chromium, _electron as electron } from '@playwright/test'
import type { ElectronApplication, Page } from '@playwright/test'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { appEnv, req, root, sleep, type TestEnv } from './env'

const MAIN = join(root, 'out/main/index.js')

export function launchApp(
  env: TestEnv,
  extraEnv: Record<string, string> = {}
): Promise<ElectronApplication> {
  return electron.launch({ args: [MAIN], env: appEnv(env, extraEnv) })
}

/**
 * First-run consent as the user does it: the non-dismissible modal over Overview, Grant consent,
 * then the source-setup step (Continue saves the source and starts the first sync).
 * The source is the temp base dir, whose "projects" subfolder is the fixture history.
 */
export async function grantConsentAndSetUp(page: Page, env: TestEnv): Promise<void> {
  await page.getByRole('button', { name: 'Grant consent' }).click()
  await expect(page.getByRole('heading', { name: 'Where is your Claude history?' })).toBeVisible()
  await page.getByRole('textbox', { name: 'Claude folder' }).fill(env.base)
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

/** PIDs of processes whose argv contains any needle (a debugging port flag or a temp dir). Never by name. */
export function processesNaming(needles: Array<string | undefined>): number[] {
  const out = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8' })
  return out
    .split('\n')
    .filter((l) => needles.some((n) => n && l.includes(n)))
    .map((l) => Number(l.trim().split(/\s+/)[0]))
    .filter((pid) => pid > 0 && pid !== process.pid)
}

/** Kills only processes whose argv names the given debugging port or temp dir. */
export async function killByArgv(opts: { port?: string; base?: string }): Promise<void> {
  const needles = [opts.port ? `--remote-debugging-port=${opts.port}` : undefined, opts.base]
  for (const pid of processesNaming(needles)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* already gone */
    }
  }
  await sleep(500)
}

export interface SpawnedApp {
  child: ChildProcess
  port: number
  /** Resolves when the originally spawned process exits (a relaunched one is detached). */
  closed: Promise<void>
  /** Connects over CDP to whichever process answers on the port; null if none does. */
  attach: () => Promise<Page | null>
}

/**
 * Starts Electron directly with a debugging port (app.relaunch keeps it in argv), for flows that
 * relaunch: Playwright's _electron loader would block the relaunched process.
 */
export async function spawnApp(
  env: TestEnv,
  extraEnv: Record<string, string> = {}
): Promise<SpawnedApp> {
  const port = await new Promise<number>((resolve) => {
    const srv = createServer().listen(0, '127.0.0.1', () => {
      const p = (srv.address() as { port: number }).port
      srv.close(() => resolve(p))
    })
  })
  const child = spawn(req('electron') as string, [`--remote-debugging-port=${port}`, MAIN], {
    env: appEnv(env, { COGNIVO_LOG_TO_FILE: '1', ...extraEnv }),
    stdio: 'ignore'
  })
  const closed = new Promise<void>((r) => child.once('exit', () => r()))
  const attach = async (): Promise<Page | null> => {
    for (let i = 0; i < 60; i++) {
      try {
        const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
        const pages = browser.contexts().flatMap((c) => c.pages())
        if (pages.length > 0) return pages[0]
      } catch {
        /* not up yet */
      }
      await sleep(500)
    }
    return null
  }
  return { child, port, closed, attach }
}

/** Env for specs that exercise the real Sources list: no dev history override, default source = env.base. */
export function sourcesEnv(
  env: TestEnv,
  extra: Record<string, string> = {}
): Record<string, string> {
  return {
    COGNIVO_HISTORY_DIR: '',
    CLAUDE_CONFIG_DIR: env.base,
    COGNIVO_LOG_TO_FILE: '1',
    ...extra
  }
}
