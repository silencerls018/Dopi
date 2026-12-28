// Run after building the renderer and Electron main process: node tests/ux/drama-dossier-desktop.e2e.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { imageParameterModels } from './drama-generation-parameters.mjs'
import { seedLibraryLayout, verifyLibraryLayout } from './drama-library-layout.mjs'
import { seedPickerDirectory, verifyWritingPickerLayout } from './drama-writing-picker-layout.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const require = createRequire(import.meta.url)
const pickerLayout = process.argv.includes('--skill-layout')
const layout = pickerLayout || process.argv.includes('--layout')
const temp = mkdtempSync(path.join(tmpdir(), 'dopi-dossier-'))
const userData = path.join(temp, 'user')
const projectId = 'dossier-test'
const name = 'Elena Ross'
const prompt = 'Short brown hair, ivory silk dress in daylight.'
const entry = path.join(temp, 'main.cjs')
const button = (scope, label) => scope.getByRole('button', { name: label, exact: true })
const errors = []
mkdirSync(userData)
if (pickerLayout) seedPickerDirectory(userData)
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js'))
const stamp = Date.now()
const vendor = { key: 'drama-fixture-a', name: '离线验收', enabled: true, authType: 'bearer',
  baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: stamp, updatedAt: stamp }
writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: CURRENT_CATALOG_VERSION,
  vendors: [vendor], models: imageParameterModels(vendor.key, stamp), mappings: [],
  apiKeysByVendor: { [vendor.key]: { vendorKey: vendor.key, apiKey: 'test-only', enc: 'plain', enabled: true, createdAt: stamp, updatedAt: stamp } } }))
console.log('Dossier test output:', temp)

function offlineHarness({ app, ipcMain }, profile) {
  app.setPath('userData', profile)
  app.on('browser-window-created', (_event, win) => win.setOpacity(0))
  globalThis.dossierCalls = []
  const blocked = new Set([
    'oxlyc:tasks:run', 'oxlyc:tasks:grant-spend', 'oxlyc:native-canvas:start', 'oxlyc:agents:chatV2:start',
    'oxlyc:drama-assets:write-with-api', 'oxlyc:drama-assets:run-api',
  ])
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => handle(channel, (event, ...args) => {
    const retry = globalThis.modelRetryFixture
    if (retry && channel === 'oxlyc:tasks:grant-spend') return { grantId: 'offline-' + ++retry.grants }
    if (retry && channel === 'oxlyc:tasks:run' && args[0]?.vendor === 'drama-fixture-a' &&
        args[0].request.kind === 'text_to_image') {
      const { kind, prompt, extras } = args[0].request
      retry.requests.push({ model: extras.modelKey, prompt })
      if (retry.requests.length === 1) return { id: 'denied', kind, status: 'failed',
        error: 'API 业务失败 [1200000136]: 算力不足', assets: [], raw: {} }
      return { id: 'complete', kind, status: 'succeeded', assets: [{ type: 'image', url: retry.url }], raw: {} }
    }
    if (blocked.has(channel)) {
      globalThis.dossierCalls.push(channel)
      throw Error('Offline test blocked ' + channel)
    }
    if (channel === 'oxlyc:dreamina:status' || channel === 'oxlyc:libtv:status') {
      return { installed: false, loggedIn: false }
    }
    if (channel === 'oxlyc:bots:desktop' && args[0]?.kind !== 'work-state') {
      const q = args[0]
      if (q.kind === 'prepare') return { profile: 'oxlyc', storage: { 'group-chats': {} } }
      if (q.method === 'profiles.list') return { profiles: [], bot_mode_protocol: true }
      if (q.method === 'profiles.sessions' || q.method === 'session.list') return { sessions: [] }
      return {}
    }
    return handler(event, ...args)
  })
}

writeFileSync(entry, [
  'require("electron").app.setAppPath(' + JSON.stringify(root) + ')',
  '(' + offlineHarness.toString() + ')(require("electron"),' + JSON.stringify(userData) + ')',
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
].join(';\n'))
const env = {
  ...process.env,
  OXLYC_E2E: '1',
  OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  OXLYC_ELECTRON_USER_DATA_DIR: userData,
  OXLYC_SETTINGS_DIR: userData,
  HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let current
const watch = page => {
  current = page
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => errors.push(error.message))
}
async function capture(file, rect) {
  const win = await app.browserWindow(current)
  const image = await win.evaluate(async (w, region) => {
    const scale = w.webContents.getZoomFactor()
    const area = region && Object.fromEntries(Object.entries(region).map(([key, value]) => [key, Math.round(value * scale)]))
    return (await w.capturePage(area)).toPNG().toString('base64')
  }, rect)
  writeFileSync(path.join(temp, file + '.png'), Buffer.from(image, 'base64'))
}

async function openLibrary() {
  const page = await app.firstWindow()
  watch(page)
  await page.waitForURL(url => url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
  const samples = [1, 2, 3, 4].map(n => readFileSync(path.join(root, 'resources/onboarding-demo/shot-' + n + '.jpg')).toString('base64'))
  await page.evaluate(async ({ id, samples }) => {
    const api = window.oxlycDesktop
    await api.projects.create({
      id, name: '资产档案离线验收',
      payload: {
        generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
        workbenchDocument: {
          version: 1, title: '验收', updatedAt: Date.now(),
          contentJson: { type: 'doc', content: [{ type: 'paragraph' }] },
        },
      },
    })
    const importImage = (fileName, base64) => api.assets.importFile({
      projectId: id, fileName, kind: 'upload', contentType: 'image/jpeg',
      bytes: Uint8Array.from(atob(base64), char => char.charCodeAt(0)).buffer,
    })
    await importImage('项目参考图 A.jpg', samples[0])
    await importImage('项目参考图 B.jpg', samples[1])
    const portrait = await importImage('肖像原图.jpg', samples[2])
    const second = await importImage('其他场次的原图.jpg', samples[3])
    const record = await api.projects.read(id)
    const snapshot = { ...record.payload.generationCanvas, nodes: [{
      id: 'portrait', kind: 'asset', title: '画布肖像', status: 'success', position: { x: 120, y: 80 },
      result: { id: 'portrait-result', type: 'image', url: portrait.data.url, createdAt: Date.now() },
    }] }
    const nextScene = { ...snapshot, nodes: [{
      id: 'other', kind: 'asset', title: '次场造型', status: 'success', position: { x: 130, y: 90 },
      result: { id: 'other-result', type: 'image', url: second.data.url, createdAt: Date.now() },
    }] }
    record.payload = { ...record.payload, generationCanvas: snapshot, activeGenerationCanvasId: 'first',
      generationCanvases: [{ id: 'first', name: '1-1', createdAt: 1, updatedAt: 1, snapshot },
        { id: 'second', name: '1-2', createdAt: 2, updatedAt: 2, snapshot: nextScene }] }
    await api.projects.save(id, record)
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  }, { id: projectId, samples })
  if (layout) await page.evaluate(scheme => localStorage.setItem('oxlyc-color-scheme', scheme), process.argv.includes('--light') ? 'light' : 'dark')
  await page.reload()
  if (layout) await seedLibraryLayout(page, projectId, root, pickerLayout)
  await page.locator('[data-project-card] .library-project-cover').click()
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await button(page, '画布').click()
  await page.locator('.generation-canvas-v2__stage').hover()
  const [child] = await Promise.all([app.waitForEvent('window'), button(page, '全剧资产库').click()])
  watch(child)
  const lib = child.locator('dialog.drama-workspace')
  await lib.waitFor()
  const read = () => page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, projectId)
  if (!layout) assert.equal(await read(), null)
  return { child, lib, read }
}

async function addAsset(lib, read) {
  const dossier = button(lib, '资产档案')
  await dossier.waitFor()
  assert.equal(await dossier.getAttribute('aria-pressed'), 'true', 'Initial view must be the dossier')
  await lib.getByRole('button', { name: /^(手动)?添加资产$/ }).first().click()
  const form = lib.locator('section[aria-label="手动添加资产"]')
  const field = label => form.getByRole('textbox', { name: label, exact: true })
  await button(form, '角色').click()
  await field('资产名称').fill(name)
  await field('手填场次').fill('1-1')
  await button(form, '选择图片').click()
  const picker = form.locator('.drama-asset-gallery')
  for (const item of ['画布肖像', '次场造型']) await picker.locator('[data-asset-picker-item]').filter({ hasText: item }).click()
  await button(picker, '选择 2 张图片').click()
  const ordered = form.locator('[aria-label="候选图排序"]')
  await ordered.getByText('已选 2 张').waitFor()
  assert.deepEqual(await ordered.locator('li').evaluateAll(items => items.map(item => item.title)), ['画布肖像', '次场造型'])
  await button(ordered, '清空').click()
  assert.equal(await read(), null)
  await button(form, '备注').click()
  await field('造型').fill('礼服')
  await field('生成提示词').fill(prompt)
  await button(form, '确认添加').click()
  await form.waitFor({ state: 'detached' })
  await lib.locator('.dd-header h2').filter({ hasText: name }).waitFor()
  const doc = await read()
  assert.equal(doc.library.assets.length, 1)
  const [asset] = doc.library.assets
  assert.equal(asset.subject, name)
  assert.equal(asset.prompt, prompt)
  assert.equal(asset.variant, '礼服')
  console.log('PASS default dossier and manual entry')
  return asset.id
}

async function verifySkills(lib) {
  const body = lib.locator('.drama-dossier-content')
  const choices = body.locator('.drama-studio-choices')
  const chosen = saved => choices.locator('button[aria-pressed="true"] span[data-saved="' + saved + '"]')
  const skill = saved => choices.locator('button').filter({ has: lib.page().locator('span[data-saved="' + saved + '"]') }).first()
  const output = body.locator('.drama-studio-text')
  const text = output.filter({ hasText: prompt })
  await text.waitFor()
  await body.getByText('手动编辑的提示词', { exact: true }).waitFor()
  assert.equal(await choices.getByRole('button', { name: /直接用资产词|沿用当前提示词/ }).count(), 0)
  assert.equal(await choices.locator('button[aria-pressed=true]').count(), 0)
  await skill(false).filter({ hasText: '暂无提示词' }).waitFor()
  assert.equal(await skill(false).locator('.writing-prompt-status svg').count(), 0)
  await skill(false).click()
  await chosen(false).waitFor()
  await text.waitFor({ state: 'hidden' })
  await output.filter({ hasText: '当前 Skill 暂无提示词' }).waitFor()
  await capture('empty-skill')
  await button(body, '手动编辑').click()
  const edit = lib.page().getByRole('dialog', { name: '编辑资产提示词' })
  const follow = edit.getByRole('checkbox', { name: /应用视觉设定/ })
  if (await follow.isChecked()) await follow.uncheck()
  await edit.getByLabel('主体提示词').fill('User authored, plain text.')
  await button(edit, '保存提示词').click()
  await output.getByText('User authored, plain text.', { exact: true }).waitFor()
  assert.equal(await body.locator('.dp-palette-quick').count(), 0)
  await chosen(true).filter({ hasText: '已有提示词' }).locator('svg').waitFor()
  await button(body, '查看原提示词').click()
  await text.waitFor()
  await skill(true).locator('.writing-prompt-status svg').waitFor()
  assert.equal(await choices.locator('button[aria-pressed=true]').count(), 0)
  assert.ok(await skill(true).locator('.writing-prompt-status').evaluate(el => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--oxlyc-media-success)'
    el.append(probe)
    const ok = getComputedStyle(el).color === getComputedStyle(probe).color && Number(getComputedStyle(el).fontWeight) >= 600
    probe.remove()
    return ok
  }), 'Saved prompts must remain green and bold when not selected')
  await skill(true).click()
  await output.getByText('User authored, plain text.', { exact: true }).waitFor()
  await button(body, '查看原提示词').click()
  await text.waitFor()
  console.log('PASS saved text, empty Skill and restoration')
}

async function verifyGallery(lib, read, id) {
  const gallery = lib.locator('.drama-studio-gallery')
  await button(gallery, '从项目素材选择').waitFor()
  assert.equal(await gallery.getByRole('button', { name: '添加候选图' }).count(), 0)
  await capture('gallery-empty')
  const [picker] = await Promise.all([lib.page().waitForEvent('filechooser'), button(gallery, '上传本地文件').click()])
  assert.equal(picker.isMultiple(), true)
  await picker.setFiles(['drama-library', 'cthink'].map((icon, index) => ({
    name: '候选' + (index ? 2 : 10) + '.png', mimeType: 'image/png',
    buffer: readFileSync(path.join(root, 'resources/window-icons', icon + '.png')),
  })))
  await gallery.getByText('图片版本 2', { exact: true }).waitFor()
  const record = () => read().then(doc => doc.generation[id])
  const before = await record()
  assert.equal(before.status, 'review')
  assert.ok(!before.selected && !before.provisional)
  assert.deepEqual(before.history.map(img => img.name), ['候选10.png', '候选2.png'])
  const thumbs = gallery.locator('.drama-studio-thumbs button')
  assert.equal(await thumbs.count(), 2)
  await thumbs.nth(1).click()
  const expected = await gallery.locator('.drama-studio-hero img').getAttribute('src')
  await button(gallery, '设为定稿').click()
  await gallery.locator('.drama-studio-hero').getByText(/已定稿/).waitFor()
  const after = await record()
  assert.equal(after.status, 'ready')
  assert.equal(after.selected.url, expected)
  assert.equal(new Set(after.history.map(img => img.mediaKey)).size, 2)
  await capture('dossier')
  const main = gallery.locator('.drama-studio-hero img')
  await main.hover()
  await lib.page().keyboard.press('Space')
  const preview = lib.page().getByRole('dialog', { name: /^查看大图/ })
  await preview.waitFor()
  await lib.page().keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await main.click({ button: 'right' })
  const reveal = lib.page().getByRole('menuitem', { name: '浏览源文件' })
  await reveal.waitFor()
  assert.equal(await reveal.isEnabled(), true)
  await lib.page().keyboard.press('Escape')
  await reveal.waitFor({ state: 'hidden' })
  console.log('PASS hover + Space and source-file action')
  console.log('PASS multiple candidate upload, ordering and explicit approval')
}

async function verifyProjectGallery(lib, read, id) {
  const gallery = lib.locator('.drama-studio-gallery')
  const open = button(gallery, '从项目素材选择')
  const picker = lib.locator('.drama-asset-gallery')
  const project = picker.getByRole('button', { name: /^项目素材/ })
  const canvas = picker.getByRole('button', { name: /^当前画布/ })
  const search = picker.getByLabel('搜索图片名称')
  const tile = name => picker.locator('[data-asset-picker-item]').filter({ hasText: name })
  const confirm = button(picker, '添加 2 张候选图')
  const before = await read()
  const approved = before.generation[id]
  await open.click()
  await canvas.click()
  await tile('画布肖像').waitFor()
  assert.equal(await tile('次场造型').count(), 0)
  await project.click()
  await tile('次场造型').getByText('画布 · 1-2').waitFor()
  await tile('次场造型').click()
  await button(picker, '清空选择').click()
  await tile('项目参考图 B.jpg').click()
  await tile('项目参考图 A.jpg').click()
  await confirm.waitFor()
  await tile('项目参考图 B.jpg').click()
  await button(picker, '添加 1 张候选图').waitFor()
  await tile('项目参考图 B.jpg').click()
  await confirm.waitFor()
  const upload = picker.getByLabel('上传本地文件', { exact: true })
  assert.equal(await upload.evaluate(input => input.multiple), true)
  await upload.setInputFiles(['tests/ux/fixtures/test-upload.png', 'resources/onboarding-demo/robot.jpg'].map(file => path.join(root, file)))
  await button(picker, '添加 4 张候选图').waitFor()
  await lib.page().keyboard.press('Escape')
  await picker.waitFor({ state: 'detached' })
  assert.deepEqual(await read(), before, 'Canceling a multi-selection must not save any candidates')

  await open.click()
  await project.click()
  await search.fill('参考图 A')
  await tile('项目参考图 A.jpg').click()
  await search.fill('画布肖像')
  await canvas.click()
  await tile('画布肖像').click()
  await confirm.waitFor()
  await search.fill('')
  await project.click()
  await tile('项目参考图 A.jpg').waitFor()
  assert.equal(await tile('项目参考图 A.jpg').getAttribute('aria-pressed'), 'true')
  assert.equal(await tile('项目参考图 B.jpg').getAttribute('aria-pressed'), 'false')
  await tile('项目参考图 A.jpg').locator('img').evaluate(img => img.decode())
  await tile('项目参考图 B.jpg').locator('img').evaluate(img => img.decode())
  await tile('次场造型').locator('img').evaluate(img => img.decode())
  await capture('project-gallery')
  assert.deepEqual(await read(), before, 'Changing the source or query preserves pending picks without committing them')
  await confirm.click()
  await picker.waitFor({ state: 'detached' })
  await gallery.getByText('图片版本 4', { exact: true }).waitFor()
  const after = (await read()).generation[id]
  assert.equal(after.status, 'ready')
  assert.deepEqual(after.selected, approved.selected)
  assert.deepEqual(after.history.slice(2), approved.history)
  assert.deepEqual(after.history.slice(0, 2).map(image => image.name), ['画布肖像', '项目参考图 A.jpg'],
    'Newest-first history preserves the original pick order when numbered')
  assert.equal(new Set(after.history.map(image => image.mediaKey)).size, 4)
  console.log('PASS project multi-select, cancellation, selection across filters, and preserved approved image')
}

async function verifyReferencePicker(lib, read) {
  const before = await read()
  const gallery = lib.locator('.drama-studio-gallery')
  const picker = lib.locator('.drama-asset-gallery')
  const base = gallery.locator('.drama-studio-base')
  const options = gallery.getByRole('group', { name: '切换生图底图' }).locator('button')
  const status = async (name, n) => {
    await base.getByText(name, { exact: true }).waitFor()
    assert.equal(await options.count(), 2)
    assert.equal(await options.nth(n).getAttribute('aria-pressed'), 'true')
    assert.equal(await options.nth(1 - n).getAttribute('aria-pressed'), 'false')
    assert.equal(await base.locator('img').getAttribute('src'), await options.nth(n).locator('img').getAttribute('src'))
  }
  await button(gallery, '选择底图').click()
  const tile = name => picker.locator('[data-asset-picker-item]').filter({ hasText: name })
  await tile('画布肖像').hover()
  await lib.page().keyboard.press('Space')
  const preview = lib.page().getByRole('dialog', { name: /^查看大图/ })
  await preview.waitFor()
  await lib.page().keyboard.press('Escape')
  await preview.waitFor({ state: 'hidden' })
  await tile('画布肖像').click()
  await tile('项目参考图 B.jpg').click()
  await button(picker, '选用 2 张底图').click()
  await picker.waitFor({ state: 'detached' })
  await status('画布肖像', 0)
  await options.nth(1).click()
  await status('项目参考图 B.jpg', 1)
  await capture('project-bases')
  await button(gallery, '重选底图').click()
  const upload = picker.getByLabel('上传本地文件', { exact: true })
  assert.equal(await upload.evaluate(input => input.multiple), true)
  await upload.setInputFiles(['tests/ux/fixtures/reference-b.png', 'tests/ux/fixtures/reference-a.png'].map(file => path.join(root, file)))
  await picker.waitFor({ state: 'detached' })
  await status('reference-a.png', 0)
  await options.nth(1).click()
  await status('reference-b.png', 1)
  await button(base, '取消指定').click()
  await base.waitFor({ state: 'detached' })
  assert.deepEqual(await read(), before, 'Switching temporary references must not touch approved images or candidate versions')
  console.log('PASS gallery Space preview, multiple project and local references, switching and canceling a reference')
}

async function verifyViews(child, lib, read) {
  assert.deepEqual(await lib.locator('.drama-view-switch button').allTextContents(), ['资产档案', '按场制作', '人物关系'])
  await lib.locator('.dd-search input').fill(name)
  await button(lib, '总览').click()
  assert.equal(await lib.getByLabel('搜索资产', { exact: true }).inputValue(), name)
  await button(lib, '批量制作').click()
  await button(lib, '全选筛选结果').click()
  assert.equal(await lib.locator('.drama-writing-target input:checked').count(), 1)
  await button(lib, '批量写词').click()
  await lib.locator('.rewrite-bar').getByText('开始写词（1）').waitFor()
  assert.equal(await lib.locator('.rewrite-bar').getByText('全选筛选结果').count(), 0)
  await button(lib, '返回选择').click()
  await button(lib, '退出批量').click()
  await lib.locator('.character-wardrobe').getByText(name).first().waitFor()
  await button(lib, '按造型').click()
  await lib.locator('.drama-asset-list').getByText(name, { exact: false }).first().waitFor()
  const before = await read()
  const first = before.library.assets[0].id
  await lib.locator('.drama-asset-list .drama-name').filter({ hasText: name }).first().click()
  await lib.locator('.dd-header h2').filter({ hasText: name }).waitFor()
  assert.equal(await lib.locator('.dd-search input').inputValue(), name)
  await lib.locator('.dd-search input').fill('')
  await button(lib, '从项目素材选择').click()
  const picker = lib.locator('.drama-asset-gallery')
  for (const item of ['项目参考图 B.jpg', '次场造型']) await picker.locator('[data-asset-picker-item]').filter({ hasText: item }).click()
  await button(picker, '添加 2 张候选图').click()
  await picker.waitFor({ state: 'detached' })
  const after = (await read()).generation[first]
  assert.deepEqual(after.selected, before.generation[first].selected)
  assert.deepEqual(after.history.slice(0, 2).map(item => item.name), ['次场造型', '项目参考图 B.jpg'])
  const hero = lib.locator('.drama-studio-hero')
  await hero.getByText('候选图').waitFor()
  const thumbnail = await hero.locator('img').getAttribute('src')
  await button(lib, '管理资产').click()
  const details = lib.locator('.drama-inspector')
  await details.getByLabel('资产名称').waitFor()
  assert.equal(await details.getByRole('button', { name: /添加候选图|编辑用词|生成图片|再生成候选图|选为定稿/ }).count(), 0)
  await button(details, '关闭资产详情').click()
  assert.equal(await hero.locator('img').getAttribute('src'), thumbnail)
  const approved = lib.locator('.drama-studio-thumbs button:has(svg)')
  assert.equal(await approved.count(), 1)
  assert.equal(await approved.locator('img').getAttribute('src'), after.selected.url)
  await approved.click()
  console.log('PASS overview, batch selection and shared project picker in the dossier')
  await lib.locator('.drama-studio-hero').getByText(/已定稿/).waitFor()
  await button(lib, '全剧视觉设定').click()
  const profile = child.getByRole('dialog', { name: '全剧视觉设定', exact: true })
  await profile.waitFor()
  await capture('visual-profile')
  await button(profile, '选择配色方案').click()
  const palette = child.getByRole('dialog', { name: '配色方案', exact: true })
  await palette.waitFor()
  const rows = palette.locator('.dp-palette-tile')
  assert.equal(await rows.count(), 67)
  await palette.getByLabel('搜索配色方案').fill('G01')
  assert.equal(await rows.count(), 1)
  await rows.first().click()
  await palette.waitFor({ state: 'detached' })
  await button(profile, '保存全剧设定').click()
  await profile.waitFor({ state: 'detached' })
  const output = lib.locator('.drama-studio-text')
  const globalColor = '#8EBBD2 (Mist Blue)'
  await output.filter({ hasText: globalColor }).waitFor()
  const quick = lib.locator('.dp-palette-quick .dp-palette-tile')
  assert.equal(await quick.count(), 5)
  await quick.first().click()
  await output.filter({ hasText: '#53633D (Moss Green)' }).waitFor()
  assert.ok(!(await output.innerText()).includes(globalColor), 'Local colors replace the inherited palette')
  const changed = await read()
  assert.equal(changed.library.visualProfile.palette.id, 'G01')
  assert.equal(changed.library.assets[0].visualProfile.palette.id, '03')
  await lib.locator('.dp-palette-reset').click()
  await output.filter({ hasText: globalColor }).waitFor()
  assert.equal((await read()).library.assets[0].prompt, prompt)
  console.log('PASS list, dossier, visual profile, project palette and local override/reset')
}

async function verifyEditing(child, lib, read) {
  const output = lib.locator('.drama-studio-text')
  const current = lib.locator('.drama-studio-grid')
  await button(current, '白').click()
  await output.filter({ hasText: 'Solid white background' }).waitFor()
  await button(current, '黑').click()
  await output.filter({ hasText: 'Solid black background' }).waitFor()
  assert.ok(!(await output.innerText()).includes('Solid white background'))
  await button(current, '手动编辑').click()
  const editor = child.getByRole('dialog', { name: '编辑资产提示词' })
  const field = editor.getByRole('textbox', { name: '主体提示词' })
  const body = 'Brown eyes. ' + await field.inputValue()
  await field.fill(body)
  await field.evaluate(area => { area.setSelectionRange(0, 10); area.dispatchEvent(new Event('select')) })
  await editor.getByText('仅改选区').waitFor()
  await capture('editor')
  await button(editor, '保存提示词').click()
  await editor.waitFor({ state: 'detached' })
  await output.filter({ hasText: body }).waitFor()
  await button(current, '按此图修改').click()
  await button(current, '换装与高级生成').click()
  const advanced = lib.locator('.drama-batch-sheet')
  await advanced.waitFor()
  const prompts = await advanced.locator('textarea').evaluateAll(items => items.map(item => item.value))
  assert.ok(prompts.some(text => text.includes('Brown eyes.') && text.includes('Mist Blue')), 'Advanced generator keeps edited subject and palette')
  await capture('advanced')
  await button(advanced, '关闭').first().click()
  await advanced.waitFor({ state: 'detached' })
  await button(lib, '总览').click()
  await button(lib, '详情').click()
  await output.filter({ hasText: body }).waitFor()
  await button(current, '三视图').click()
  const sheet = lib.locator('.drama-batch-sheet')
  await sheet.locator('.drama-turnaround-prompt').waitFor()
  assert.equal(await sheet.locator('.drama-turnaround-source img').count(), 1)
  await child.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  await button(lib, '添加服装').click()
  const form = lib.locator('section[aria-label="添加造型或状态"]')
  await form.getByLabel('造型或状态名称').fill('雪地冬装')
  await button(form, '手动填写').click()
  await form.getByLabel('手填场次').fill('1-2')
  await form.locator('button[type=submit]').click()
  await form.waitFor({ state: 'detached' })
  await output.filter({ hasText: '雪地冬装' }).waitFor()
  const doc = await read()
  const [portrait, winter] = doc.library.assets
  assert.equal(winter.dependencies[0].sourceId, portrait.id)
  assert.equal(await current.locator('.drama-studio-base img').getAttribute('src'), doc.generation[portrait.id].selected.url)
  assert.match(await output.innerText(), /图1.*长相/)
  await capture('wardrobe')
  console.log('PASS background, manual editing, turnaround and new outfit with finalized portrait')
  const win = await app.browserWindow(child)
  await win.evaluate(w => { if (w.isMaximized()) w.unmaximize(); w.setContentSize(860, 620); w.webContents.setZoomFactor(1.25) })
  await child.waitForFunction(() => innerWidth < 920)
  await button(current, '生成换装图').scrollIntoViewIfNeeded()
  await capture('compact')
  const widths = await lib.locator('.drama-top, .drama-dossier, .drama-dossier-detail, .drama-studio-grid').evaluateAll(items =>
    items.filter(el => el.scrollWidth > el.clientWidth + 2).map(el => [el.className, el.clientWidth, el.scrollWidth]))
  assert.deepEqual(widths, [], 'No horizontal clipping in a compact window')
  const open = button(current, '从项目素材选择')
  await open.click()
  const picker = lib.locator('.drama-asset-gallery')
  await picker.locator('[data-asset-picker-item]').filter({ hasText: '次场造型' }).click()
  await button(picker, '添加 1 张候选图').waitFor()
  const size = await picker.evaluate(el => ({ client: el.clientWidth, scroll: el.scrollWidth,
    height: el.querySelector('.drama-gallery-scroll').clientHeight }))
  assert.ok(size.client >= 360 && size.scroll <= size.client + 1 && size.height > 90, JSON.stringify(size))
  await picker.locator('[data-asset-picker-item]').filter({ hasText: '次场造型' }).locator('img').evaluate(img => img.decode())
  await capture('compact-picker')
  await child.keyboard.press('Escape')
  await picker.waitFor({ state: 'detached' })
  await open.and(child.locator(':focus')).waitFor({ timeout: 3000 })
  console.log('PASS compact independent library window')
}

async function verifyModelRetry(lib, read, id, advanced) {
  const body = lib.locator('.drama-dossier-content')
  const output = body.locator('.drama-studio-output')
  const generate = button(output, '生成图片')
  const select = async name => {
    await output.locator('.node-inline-composer__model').click()
    await lib.locator('.drama-parameter-popovers').getByRole('option', { name }).click()
  }
  const url = await app.firstWindow().then(page => page.evaluate(async ({ projectId, bytes }) =>
    (await window.oxlycDesktop.dramaAssets.image(projectId, '换模型重试.png', Uint8Array.from(bytes).buffer)).url,
  { projectId, bytes: Array.from(readFileSync(path.join(root, 'resources/window-icons/drama-library.png'))) }))
  await app.evaluate((_, url) => { globalThis.modelRetryFixture = { url, requests: [], grants: 0 } }, url)
  const fixture = () => app.evaluate(() => globalThis.modelRetryFixture)
  await select(/参数验收单图/)
  const position = await body.evaluate(el => el.getBoundingClientRect().top)
  await generate.click()
  await body.getByRole('alert').filter({ hasText: '算力不足' }).waitFor()
  assert.equal(await body.evaluate(el => el.getBoundingClientRect().top), position, 'Batch feedback should not push down the dossier')
  const doc = await read()
  const failed = doc.generation[id]
  assert.equal(failed.status, 'failed')
  assert.deepEqual(doc.generationBatches[failed.batchId].remaining, [id])
  await select(/参数验收 Lib Image/)
  await generate.waitFor()
  await generate.scrollIntoViewIfNeeded()
  await capture('retry-model')
  const before = await fixture()
  assert.equal(before.requests.length, 1, 'Changing the model must never submit a task')
  assert.equal(await generate.isDisabled(), false, 'Retry is blocked: ' + await generate.getAttribute('title'))
  if (advanced) {
    await button(body, '换装与高级生成').click()
    const sheet = lib.locator('.drama-batch-sheet')
    const direct = sheet.locator('[data-direct-generation]')
    await direct.waitFor()
    await capture('retry-advanced')
    await direct.click()
    await sheet.waitFor({ state: 'detached' })
    await lib.getByText(/本批已出图 1 项/).first().waitFor()
  } else {
    await generate.click()
    await body.getByText('生成完成，图片已保存在当前资产。', { exact: true }).waitFor()
  }
  const done = await read()
  const result = await fixture()
  assert.equal(result.grants, 2)
  assert.deepEqual(result.requests.map(r => r.model), ['drama-flat-image', 'lib-image-2.5-s'])
  assert.ok(result.requests.every(r => r.prompt.includes(prompt)))
  assert.equal(done.generation[id].history.length, 1)
  assert.ok(!done.generation[id].error)
  assert.deepEqual(done.generationBatches, {})
  console.log('PASS rejected image → change model → single successful retry', result.requests.map(r => r.model))
}

async function verifyDossier(child, lib, read, id) {
  await verifySkills(lib)
  await verifyGallery(lib, read, id)
  await verifyProjectGallery(lib, read, id)
  await verifyReferencePicker(lib, read)
  await verifyViews(child, lib, read)
  await verifyEditing(child, lib, read)
}

try {
  const { child, lib, read } = await openLibrary()
  if (pickerLayout) await verifyWritingPickerLayout({ app, child, lib, capture, projectId, userData })
  else if (layout) await verifyLibraryLayout({ app, child, lib, capture })
  else {
    const id = await addAsset(lib, read)
    const advanced = process.argv.includes('--advanced-retry')
    if (advanced || process.argv.includes('--model-retry')) await verifyModelRetry(lib, read, id, advanced)
    else await verifyDossier(child, lib, read, id)
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(await app.evaluate(() => globalThis.dossierCalls), [], 'No paid operations allowed')
  console.log('PASS offline dossier desktop test')
} catch (error) {
  if (current && !current.isClosed()) {
    await capture('failed').catch(() => {})
    console.error((await current.locator('body').innerText({ timeout: 2500 }).catch(() => '')).slice(-2500))
  }
  console.error(errors, await app.evaluate(() => globalThis.dossierCalls).catch(() => []))
  throw error
} finally {
  await app.close()
}
