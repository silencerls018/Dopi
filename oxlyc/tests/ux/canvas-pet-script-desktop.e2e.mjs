// node tests/ux/canvas-pet-script-desktop.e2e.mjs
// Real sandboxed preload, desktop extraction and disk checkpoint. The two
// preview handlers are bound to one disposable project, never a user's library.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { _electron as electron } from 'playwright'
import { bundlePreload } from '../../scripts/build-electron.mjs'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const output = path.resolve('.artifacts/canvas-pet-script-desktop')
mkdirSync(output, { recursive: true })
const root = mkdtempSync(path.join(output, 'project-'))
const entry = path.join(root, 'main.cjs')
await Promise.all([
  bundlePreload(process.cwd(), root),
  build({ bundle: true, platform: 'node', format: 'cjs', packages: 'external', outfile: entry, stdin: {
    resolveDir: process.cwd(),
    contents: `
      const { app, BrowserWindow, ipcMain } = require('electron')
      const path = require('node:path')
      const { registerScriptImportIpc } = require('./electron/files/scriptImportIpc')
      const { readSkillDraft, saveSkillDraft } = require('./electron/dramaAssets/draftStore')
      let win
      app.whenReady().then(async () => {
        registerScriptImportIpc()
        ipcMain.handle('oxlyc:drama-assets:read-writing-preview', (_, id, scope) => readSkillDraft(__dirname, id, scope))
        ipcMain.handle('oxlyc:drama-assets:save-writing-preview', (_, id, scope, version, value) =>
          saveSkillDraft(__dirname, id, version, value, scope))
        win = new BrowserWindow({ show: false, webPreferences: {
          sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'preload.js')
        } })
        await win.loadURL('data:text/html,<title>Script checkpoint</title>')
      })
    `,
  } }),
])
const desktop = await electron.launch({ args: ['--user-data-dir=' + path.join(root, 'profile'), entry], timeout: 20000 })
try {
  const page = await desktop.firstWindow({ timeout: 15000 })
  await page.waitForFunction(() => document.title === 'Script checkpoint' && window.oxlycDesktop?.dramaAssets, null, { timeout: 8000 })
  const result = await page.evaluate(async () => {
    const { script, dramaAssets: api } = window.oxlycDesktop
    const extract = await script.extract('分场稿.txt', new TextEncoder().encode('《潮汐邮局》\n1-1 邮局内').buffer)
    const events = []
    const off = api.onWritingPreviewSaved('pilot', event => events.push(event))
    const value = { wanted: ['key'], started: true, changed: [{
      asset: { id: 'key', name: '铜钥匙', category: 'prop', script: '私人原稿' }, prompt: '候选正文',
    }] }
    const saved = await api.saveWritingPreview('pilot', 'library', 0, value)
    let refused = false
    try { await api.saveWritingPreview('pilot', 'library', 0, value) } catch { refused = true }
    const read = await api.readWritingPreview('pilot', 'library')
    off()
    await api.saveWritingPreview('pilot', 'library', saved, null)
    return { events, saved, refused, read, extract, isolated: typeof window.require === 'undefined' }
  })
  assert.ok(result.isolated && result.refused)
  assert.equal(result.saved, 1)
  assert.deepEqual(result.extract, { ok: true, text: '《潮汐邮局》\n1-1 邮局内' })
  assert.equal(result.read.value.changed[0].prompt, '候选正文')
  assert.deepEqual(result.events, [{ projectId: 'pilot', scope: 'library', revision: 1, started: true, wantedCount: 1,
    cards: [{ id: 'key', name: '铜钥匙', category: 'prop', count: 1 }] }])
  const cleared = JSON.parse(readFileSync(path.join(root, '.oxlyc/drama-writing-previews/library.json'), 'utf8'))
  assert.equal(cleared.revision, 2)
  assert.equal(cleared.value, null)
  console.log('PASS isolated Electron, project draft save, stale revision rejection, unsubscribe and minimal card receipt')
} finally {
  await desktop.close()
}
