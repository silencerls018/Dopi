import { _electron as electron } from 'playwright'
import { checkAssistantLayout } from './helpers/expandedPromptAssistant.mjs'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-reference-dock-'))
const output = path.join(root, '.artifacts', 'node-reference-dock-desktop')
const userData = path.join(temp, 'user-data')
mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.maximize=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  "if(channel==='oxlyc:tasks:run')throw Error('Generation disabled in layout test');",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
const errors = []
let page
async function runChecks() {
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')

  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1500, 1100))
  const projectRoot = await page.evaluate(async () => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    window.oxlycDesktop.modelCatalog.upsertVendor({ key: 'layout-test', name: '布局测试', enabled: true, authType: 'none', baseUrlHint: 'http://127.0.0.1:1' })
    window.oxlycDesktop.modelCatalog.upsertModel({ vendorKey: 'layout-test', modelKey: 'layout-seedance', kind: 'video', labelZh: 'LibTV · Seedance 2.5', enabled: true, meta: { archetypeId: 'libtv-seedance-25' } })
    const urls = Array.from({ length: 8 }, (_, i) => 'oxlyc-local://asset/reference-dock-test/assets/ref-' + i + '.png')
    const nodes = [{ id: 'dock-video', kind: 'video', title: '节点输入框排版测试', categoryId: 'shots', position: { x: 180, y: 140 }, size: { width: 600, height: 280 }, status: 'idle',
      prompt: '镜头02：白虎的手仍按在玄武右肩上，视线落在伤口处。语气很轻地判断这只是皮外伤。玄武随后抬眼，望向远处竹林。\n'.repeat(12),
      meta: { modelKey: 'layout-seedance', modelVendor: 'layout-test', vendor: 'layout-test', modelLabel: 'LibTV · Seedance 2.5', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' }, referenceImageUrls: urls, ratio: '16:9', aspect_ratio_user_set: true, duration: 5, resolution: '720p' } },
      { id: 'source-image', kind: 'asset', title: '待添加参考', categoryId: 'shots', position: { x: 1000, y: 140 }, size: { width: 250, height: 200 }, status: 'success', result: { id: 'ref-extra', type: 'image', url: 'oxlyc-local://asset/reference-dock-test/assets/ref-8.png', createdAt: 1 } }]
    const record = await window.oxlycDesktop.projects.create({ id: 'reference-dock-test', name: '输入框布局隔离测试', version: 2, payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    return record.lastKnownRootPath
  })
  const fs = await import('node:fs/promises')
  await fs.mkdir(path.join(projectRoot, 'assets'), { recursive: true })
  for (let i = 0; i < 9; i++) await fs.copyFile(new URL('./fixtures/reference-' + (i % 2 ? 'b' : 'a') + '.png', import.meta.url), path.join(projectRoot, 'assets/ref-' + i + '.png'))
  if (process.argv.includes('--assistant-layout')) {
    const saved = await page.evaluate(async () => {
      const thread = { id: 'layout-history', title: '镜头衔接', createdAt: 1, updatedAt: 2,
        messages: Array.from({ length: 16 }, (_, i) => i % 2
          ? { role: 'assistant', id: 'reply-' + i, content: '上一镜结束时，玄武抬眼望向竹林。下一镜可以从他的视线方向切入。' }
          : { role: 'user', id: 'ask-' + i, content: '帮我检查镜头之间的视线衔接。' }) }
      return window.oxlycDesktop.conversations.write('reference-dock-test', { roles: {
        'canvas-assistant': { generation: { activeId: thread.id, threads: [thread] } },
      } })
    })
    assert.ok(saved.ok)
  }
  await page.evaluate(() => { location.hash = '/studio?projectId=reference-dock-test' }); await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  const node = page.locator('[data-node-id="dock-video"]')
  if (process.argv.includes('--assistant-layout')) {
    await checkAssistantLayout(page, node, output)
    assert.deepEqual(errors, [])
    console.log('PASS: production Electron, four docking edges, floating and resizing, responsive conversation and composer, prompt and draft retention')
    return
  }
  await node.locator('.node-inline-composer__prompt-preview').click()
  const card = node.locator('.node-inline-composer__card')
  const checkPendants = async () => {
    const geometry = await node.evaluate(element => {
      const rect = selector => element.querySelector(selector).getBoundingClientRect()
      const media = rect('.node-inline-composer__media'), prompt = rect('.node-inline-composer__prompt-shell')
      const toggle = rect('[data-inline-reference-toggle]'), generate = rect('.node-inline-composer__run-controls button')
      const dock = element.querySelector('[data-inline-reference-dock]').dataset.inlineReferenceDock
      const tools = rect('.node-inline-composer__tools'), refs = rect('.node-inline-composer__references')
      const text = element.querySelector('.ProseMirror, .prompt-document-preview'), range = document.createRange()
      const first = document.createTreeWalker(text, NodeFilter.SHOW_TEXT).nextNode()
      range.setStart(first, 0); range.setEnd(first, 1)
      return { glyphHeight: range.getBoundingClientRect().height, zoom: media.width / element.querySelector('.node-inline-composer__media').offsetWidth,
        promptFont: getComputedStyle(text).fontSize, modelFont: getComputedStyle(element.querySelector('.node-inline-composer__model')).fontSize,
        dock, toolbarInside: generate.right <= prompt.right + 1 && refs.right < tools.left, toolsHeight: tools.height, generateHeight: generate.height, textWidth: prompt.width, mediaWidth: media.width, leftDifference: prompt.left - media.left,
        baselineDifference: toggle.y + toggle.height / 2 - generate.y - generate.height / 2,
        leftGap: prompt.left - toggle.right, rightGap: generate.left - prompt.right,
        textHeight: element.querySelector('.node-inline-composer__prompt, .node-inline-composer__prompt-preview').clientHeight }
    })
    assert.ok(Math.abs(geometry.textWidth - geometry.mediaWidth) < 1 && Math.abs(geometry.leftDifference) < 1, JSON.stringify(geometry))
    assert.ok(Math.abs(geometry.baselineDifference) < 1 && geometry.leftGap > 0 && (geometry.dock === 'left' ? geometry.rightGap > 0 : geometry.toolbarInside), JSON.stringify(geometry))
    assert.equal(geometry.textHeight, 168)
    assert.ok(Math.abs(geometry.glyphHeight / geometry.zoom - 16) < 1, JSON.stringify(geometry))
    assert.equal(geometry.promptFont, geometry.modelFont)
    if (geometry.dock === 'bottom') assert.ok(Math.abs(geometry.toolsHeight - geometry.generateHeight) < 1, JSON.stringify(geometry))
  }
  const capture = async name => {
    // Production fit-to-view can scale the node; include the rendered pendants,
    // not a fixed screen-pixel padding around the central text card.
    const clip = await node.evaluate(element => {
      const boxes = [...element.querySelectorAll('.node-inline-composer__prompt-shell, .node-inline-composer__references, [data-inline-reference-toggle], .node-inline-composer__action-row, .node-inline-composer__parameters')].map(el => el.getBoundingClientRect())
      const x = Math.max(0, Math.min(...boxes.map(box => box.left)) - 4), y = Math.max(0, Math.min(...boxes.map(box => box.top)) - 4)
      return { x, y, width: Math.min(innerWidth, Math.max(...boxes.map(box => box.right)) + 4) - x, height: Math.min(innerHeight, Math.max(...boxes.map(box => box.bottom)) + 4) - y }
    })
    await page.screenshot({ path: path.join(output, name), clip })
  }
  await card.locator('.ProseMirror').waitFor()
  assert.equal(await card.getAttribute('data-inline-reference-dock'), 'left')
  assert.equal(await card.locator('[data-asset-reference-tile]').count(), 8)
  await checkPendants()
  await capture('left.png')
  await card.locator('[data-inline-reference-toggle]').click()
  assert.equal(await card.getAttribute('data-inline-reference-dock'), 'bottom')
  await checkPendants()
  await capture('bottom.png')
  await card.locator('[data-inline-expand]').click()
  const expanded = page.locator('[data-expanded-node-prompt]')
  // Actual cached files must cover the expanded tile's physical pixels, including OS scaling.
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('[data-expanded-node-prompt] [data-asset-reference-tile] img')]
    return images.length === 8 && images.every(img => img.complete && Math.max(img.naturalWidth, img.naturalHeight) >= img.getBoundingClientRect().width * devicePixelRatio - 1)
  })
  await expanded.locator('[data-add-asset]').click()
  const picker = page.locator('[data-asset-picker-popover]')
  await picker.waitFor()
  const addBox = await expanded.locator('[data-add-asset]').boundingBox(), pickerBox = await picker.boundingBox()
  assert.equal(await picker.getAttribute('data-placement'), 'right')
  assert.ok(Math.abs(pickerBox.x - addBox.x - addBox.width - 4) < 1 && Math.abs(pickerBox.y - addBox.y) < 1, JSON.stringify({ addBox, pickerBox }))
  assert.ok((await picker.locator('[data-asset-picker-item] .rp-thumb').first().boundingBox()).width >= 96)
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-asset-picker-popover] [data-asset-picker-item] img')
    return img?.complete && Math.max(img.naturalWidth, img.naturalHeight) >= img.getBoundingClientRect().width * devicePixelRatio - 1
  })
  await expanded.locator('section').screenshot({ path: path.join(output, 'expanded-picker.png') })
  await page.locator('[data-asset-picker-popover]').getByRole('button', { name: '待添加参考', exact: true }).click()
  assert.equal(await expanded.locator('[data-asset-reference-tile]').count(), 9)
  await expanded.locator('[data-asset-reference-tile]').first().getByRole('button', { name: /^移除/ }).click()
  assert.equal(await expanded.locator('[data-asset-reference-tile]').count(), 8)
  await expanded.locator('section').screenshot({ path: path.join(output, 'expanded.png') })
  await page.keyboard.press('Escape')
  await expanded.waitFor({ state: 'detached' })
  await page.waitForTimeout(1500)
  await page.reload()
  await page.locator('.generation-canvas-v2__stage').waitFor()
  assert.equal(await card.getAttribute('data-inline-reference-dock'), 'bottom')
  await checkPendants()
  await node.locator('.node-inline-composer__prompt-preview').click()
  await card.locator('[data-asset-reference-tile]').first().waitFor()
  assert.equal(await card.locator('[data-asset-reference-tile]').count(), 8)
  await card.locator('[data-inline-reference-toggle]').click()
  await page.evaluate(() => document.documentElement.dataset.mantineColorScheme = 'light')
  await checkPendants()
  await capture('left-light.png')
  assert.deepEqual(errors, [])
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ passed: true, productionElectron: true, externalPendants: true, mediaWidthPrompt: true, alignedBottomControls: true, isolatedProject: true, persistedDock: true, sharedReferenceAddRemove: true, buttonAnchoredPicker: true, pickerTileSize: 96, cachedPreviewPixelDensity: 'verified', rendererErrors: errors, modelCalls: 0, projectRoot }, null, 2))
  console.log('PASS: production Electron, button-anchored 96px picker, real cache pixel density, external pendants, persisted dock, shared add/remove, dark/light, zero renderer errors or model calls')
}
try {
  await runChecks()
} catch (error) {
  if (page) { await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}); console.error((await page.locator('body').innerText()).slice(-2200)) }
  throw error
} finally { await app.close() }
