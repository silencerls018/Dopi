import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { unzipSync } from 'fflate'
import { isolatedElectronLaunchOptions } from './helpers/electronFixture.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-project-archive-'))
const archive = path.join(temp, '项目交接.zip')
const extracted = path.join(temp, '手动解压')
const entry = path.join(temp, 'main.cjs')
const id = 'archive-roundtrip'
const name = '交接样片'
const media = 'assets/imported/参考图.png'
const image = await fs.readFile(path.join(root, 'tests/ux/fixtures/reference-a.png'))
const notes = '.notes/未入库的备注.txt'
const noteText = '第 2 场需要保留场景音。'
const empty = '片段/待剪辑'

await fs.writeFile(entry, [
  "const { app, dialog, BrowserWindow } = require('electron')",
  'app.setAppPath(' + JSON.stringify(root) + ')',
  'BrowserWindow.prototype.show = function() {}',
  'dialog.showErrorBox = (_title, message) => console.error(message)',
  'dialog.showSaveDialog = async () => ({ canceled: false, filePath: ' + JSON.stringify(archive) + ' })',
  'dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.FIXTURE_OPEN_PATH] })',
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
].join('\n'))

async function withProfile(profile, openPath, run, launchWithZip = false) {
  const profileDir = path.join(temp, profile)
  const { env } = isolatedElectronLaunchOptions(root, profileDir)
  delete env.ELECTRON_RUN_AS_NODE
  delete env.VITE_DEV_SERVER_URL
  delete env.OXLYC_DESKTOP_DEV
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'), cwd: root, args: launchWithZip ? [entry, openPath] : [entry],
    env: {
      ...env, FIXTURE_OPEN_PATH: openPath, OXLYC_DISABLE_CAPABILITY_CORE: '1',
      OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0', HERMES_HOME: path.join(profileDir, 'hermes'),
      OXLYC_HERMES_PYTHON: path.join(profileDir, 'unconfigured-python.exe'),
    },
  })
  try {
    const page = await app.firstWindow()
    page.setDefaultTimeout(25000)
    await page.waitForLoadState('domcontentloaded')
    if (launchWithZip) {
      await run(page)
      return
    }
    await page.evaluate(() => {
      localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
      for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
      location.hash = '/studio'
    })
    await page.reload()
    await page.locator('.oxlyc-library-page').waitFor()
    await run(page)
  } finally {
    await app.close()
  }
}

try {
  await withProfile('sender', '', async page => {
    const source = await page.evaluate(async ({ id, name, media }) => {
      const url = 'oxlyc-local://asset/' + id + '/' + media.split('/').map(encodeURIComponent).join('/')
      const node = { id: 'image-node', kind: 'image', title: '参考图', categoryId: 'shots',
        prompt: '雨中入场', position: { x: 120, y: 140 }, result: { type: 'image', url } }
      const snapshot = { nodes: [node], edges: [], groups: [] }
      const rec = await window.oxlycDesktop.projects.create({ id, name, version: 2, payload: {
        generationCanvas: snapshot, activeGenerationCanvasId: 's1',
        generationCanvases: [{ id: 's1', name: '第 2 场', createdAt: 1, updatedAt: 1, snapshot }],
      } })
      return rec.lastKnownRootPath
    }, { id, name, media })
    await fs.mkdir(path.join(source, path.dirname(notes)), { recursive: true })
    await fs.mkdir(path.join(source, empty), { recursive: true })
    await fs.writeFile(path.join(source, media), image)
    await fs.writeFile(path.join(source, notes), noteText)
    await page.reload()
    await page.getByRole('button', { name: '打包项目 ' + name, exact: true }).click()
    await page.getByText('项目压缩包已保存至 ' + archive, { exact: true }).waitFor()
    await fs.unlink(path.join(source, media)) // The recipient must resolve the asset from their own copy.
  })

  // Open the exported ZIP with an independent implementation, as a recipient might in Explorer.
  const files = unzipSync(await fs.readFile(archive))
  const manifest = Object.keys(files).find(key => key.endsWith('.oxlyc/project.json'))
  assert.ok(manifest, 'ZIP contains the DOPI manifest')
  const prefix = manifest.slice(0, -'.oxlyc/project.json'.length)
  assert.deepEqual(Buffer.from(files[prefix + media]), image)
  assert.equal(Buffer.from(files[prefix + notes]).toString(), noteText)
  assert.ok(files[prefix + empty + '/'], 'ZIP contains empty folders')
  await fs.mkdir(extracted)
  for (const [key, bytes] of Object.entries(files)) {
    const dest = path.resolve(extracted, key)
    assert.ok(dest.startsWith(extracted + path.sep))
    await fs.mkdir(key.endsWith('/') ? dest : path.dirname(dest), { recursive: true })
    if (!key.endsWith('/')) await fs.writeFile(dest, bytes)
  }

  for (const [profile, input, action] of [
    ['zip-recipient', archive, /打开项目压缩包/],
    ['folder-recipient', path.join(extracted, prefix), /打开已有文件夹/],
    ['file-open-recipient', archive, null],
  ]) {
    await withProfile(profile, input, async page => {
      if (action) await page.getByRole('button', { name: action }).click()
      await page.waitForFunction(id => location.hash.includes('projectId=' + id), id)
      await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
      const { lastKnownRootPath, payload } = await page.evaluate(id => window.oxlycDesktop.projects.readAsync(id), id)
      const node = payload.generationCanvases[0].snapshot.nodes[0]
      assert.equal(node.prompt, '雨中入场')
      const copiedImage = await page.evaluate(async url => Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())), node.result.url)
      assert.deepEqual(Buffer.from(copiedImage), image)
      assert.equal(await fs.readFile(path.join(lastKnownRootPath, notes), 'utf8'), noteText)
      assert.ok((await fs.stat(path.join(lastKnownRootPath, empty))).isDirectory())
      console.log('PASS', profile, 'opened the project and read its project-local media')
    }, action === null)
  }
} finally {
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 4, retryDelay: 200 })
}
