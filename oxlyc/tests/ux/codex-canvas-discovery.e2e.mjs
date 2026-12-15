// Live, catalog-only smoke test. Run from oxlyc with the normal desktop PATH and an
// existing Codex login. An optional first argument asserts the expected executable.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import { isolatedElectronLaunchOptions } from './helpers/electronFixture.mjs'
import { refreshCanvasConnection, waitCanvasConnection } from './helpers/canvasConnection.mjs'

const require = createRequire(import.meta.url)
const root = process.cwd()
const expected = process.argv[2]
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-codex-discovery-'))
const { args, env } = isolatedElectronLaunchOptions(root, temp)
for (const key of Object.keys(env)) {
  if (/^(CODEX_BIN|ELECTRON_RUN_AS_NODE|VITE_DEV_SERVER_URL|OXLYC_DESKTOP_DEV)$/i.test(key)) delete env[key]
}
Object.assign(env, {
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unused-python.exe'),
})

// Observe the real RPC, including pagination. Never replace the catalog or start a turn.
function auditCatalog(rpc) {
  globalThis.catalogReads = []
  rpc.CodexRpc = class extends rpc.CodexRpc {
    constructor(bin, ...args) {
      super(bin, ...args)
      // Retain the resolved script path even for .cmd shims launched with cmd.exe.
      this.executable = bin
    }
    async request(method, params) {
      if (method === 'turn/start' || method === 'thread/start') throw new Error('Discovery must not start a conversation')
      const response = await super.request(method, params)
      if (method === 'model/list') {
        if (!params.cursor) {
          this.rows = []
          globalThis.catalogReads.push({ executable: this.executable, rows: this.rows })
        }
        for (const row of response.data) {
          if (row.hidden || this.rows.some(other => other.id === row.model)) continue
          this.rows.push({ id: row.model, name: row.displayName || row.model, isDefault: !!row.isDefault })
        }
      }
      return response
    }
  }
}
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const { app, BrowserWindow } = require('electron')",
  'app.setAppPath(' + JSON.stringify(root) + ')',
  'BrowserWindow.prototype.show = function () {}',
  "app.commandLine.appendSwitch('disable-background-timer-throttling')",
  ';(' + auditCatalog.toString() + ')(require(' + JSON.stringify(path.join(root, 'dist-electron/ai/codexAgent/rpcClient.js')) + '))',
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
].join('\n'))

let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, ...args.slice(1)], cwd: root, env })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(45_000)
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    const id = 'codex-discovery', canvasId = 'canvas-1-1'
    const snapshot = { nodes: [{ id: 'opening', kind: 'text', title: 'QA', prompt: '', categoryId: 'shots', position: { x: 80, y: 60 } }], edges: [], groups: [] }
    await window.oxlycDesktop.projects.create({ id, name: 'Codex 模型检测', version: 2, payload: {
      generationCanvas: snapshot, activeGenerationCanvasId: canvasId,
      generationCanvases: [{ id: canvasId, name: '1-1', createdAt: 1, updatedAt: 1, snapshot }],
    } })
    localStorage.setItem('oxlyc:canvas-assistant:v1:' + JSON.stringify([id, canvasId]), JSON.stringify({ mode: 'native', agent: 'codex' }))
  })
  await page.getByText('新建空白项目', { exact: true }).first().waitFor()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await page.locator('[data-project-card]').filter({ hasText: 'Codex 模型检测' }).click()
  await page.locator('[data-node-id="opening"]').first().waitFor()
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  if (await launcher.isVisible()) await launcher.click()
  const picker = page.getByRole('combobox', { name: '本机对话模型' })
  async function verifyPicker() {
    await waitCanvasConnection(page, '本机 Codex 已连接')
    const { reads, latest } = await app.evaluate(() => ({ reads: globalThis.catalogReads.length, latest: globalThis.catalogReads.at(-1) }))
    assert.ok(latest?.rows.length, 'Expected model/list to return a visible catalog')
    const visible = await picker.locator('option:not([hidden])').evaluateAll(nodes => nodes.map(el => ({ id: el.value, name: el.textContent })))
    assert.deepEqual(visible, latest.rows.map(({ id, name }) => ({ id, name })))
    const [connection, setup] = await Promise.all([
      page.evaluate(() => window.oxlycDesktop.nativeCanvas.connectionStatus('codex')),
      page.evaluate(() => window.oxlycDesktop.nativeCanvas.clientSetup()),
    ])
    assert.equal(path.relative(connection.resolvedPath, latest.executable), '', 'Settings and canvas should resolve the same Codex')
    const warning = await page.locator('.canvas-assistant__native-controls [role=alert]').isVisible()
    const version = setup.clients.codex?.version
    console.log(JSON.stringify({ reads, executable: latest.executable, version, warning, selected: await picker.inputValue(), models: visible.map(row => row.id) }))
    if (expected) assert.equal(path.relative(expected, latest.executable), '', 'Unexpected Codex installation')
    return { reads, rows: latest.rows, version }
  }
  const initial = await verifyPicker()
  const defaultId = (initial.rows.find(row => row.isDefault) || initial.rows[0]).id
  assert.equal(await picker.inputValue(), defaultId)
  const preference = initial.rows.find(row => row.id !== defaultId)?.id || defaultId
  await picker.selectOption(preference)
  await refreshCanvasConnection(page)
  const refreshed = await verifyPicker()
  assert.ok(refreshed.reads > initial.reads, 'Manual refresh must reach Codex')
  assert.ok(refreshed.version, 'Manual refresh must detect the selected Codex version')
  if (refreshed.rows.some(row => row.id === preference)) assert.equal(await picker.inputValue(), preference)
  assert.deepEqual(errors, [])
} finally {
  await app?.close()
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
