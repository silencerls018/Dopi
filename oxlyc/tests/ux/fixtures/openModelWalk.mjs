import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright'

const require = createRequire(import.meta.url)
export const repoRoot = fileURLToPath(new URL('../../../', import.meta.url))

export async function withModelWalk(id, name, nodes, run) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-model-walk-'))
  const settings = path.join(base, 'settings')
  const projects = path.join(base, 'projects')
  fs.mkdirSync(settings, { recursive: true })
  fs.mkdirSync(projects, { recursive: true })
  const env = {
    ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings, OXLYC_PROJECTS_DIR: projects,
    HERMES_HOME: path.join(base, 'hermes'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  delete env.OXLYC_DESKTOP_DEV
  const app = await electron.launch({ executablePath: require('electron'), args: ['.', `--user-data-dir=${settings}`], cwd: repoRoot, env })
  try {
    const win = await app.firstWindow()
    const url = pathToFileURL(path.join(repoRoot, 'dist/index.html'))
    url.searchParams.set('step', 'generate')
    url.hash = `/studio?projectId=${id}`
    await win.waitForURL(/index\.html/, { timeout: 30000 })
    await win.waitForLoadState('domcontentloaded')
    await win.evaluate(async ({ id, name, nodes }) => {
      for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) {
        localStorage.setItem(key, 'seen')
      }
      localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
      await window.oxlycDesktop.projects.create({
        id, name, version: 2, payload: { generationCanvas: { nodes, edges: [], selectedNodeIds: [], groups: [] } },
      })
    }, { id, name, nodes })
    await win.goto(url.href, { waitUntil: 'domcontentloaded' })
    await win.locator(`[data-node-id="${nodes[0].id}"]`).first().waitFor({ state: 'visible', timeout: 15000 })
    await run(win)
  } finally {
    await app.close()
  }
}

export async function selectModelNode(win, id) {
  const node = win.locator(`[data-node-id="${id}"]`).first()
  await node.click({ timeout: 10000 })
  const card = node.locator('.generation-canvas-v2-node__composer-card')
  await card.waitFor({ state: 'visible', timeout: 10000 })
  return card
}
