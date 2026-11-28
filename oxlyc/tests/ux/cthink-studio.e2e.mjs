// Isolated Electron window regression. Uses mocked model tasks; no real model downloads or generation.
// pnpm run build:electron && node scripts/build-tailwind.mjs
// Start pnpm exec vite --host 127.0.0.1 --port 5385, then node tests/ux/cthink-studio.e2e.mjs
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'cthink-window-test-'))
const entry = path.join(temp, 'main.cjs')
const renderer = process.env.OXLYC_TEST_RENDERER_URL || 'http://127.0.0.1:5385'
fs.writeFileSync(entry, `
const {app, BrowserWindow} = require('electron');
globalThis.testRequire = require;
const {cthinkWindowOptions} = require(${JSON.stringify(path.join(root, 'dist-electron/window/cthinkWindow.js'))});
app.setPath('userData', ${JSON.stringify(path.join(temp, 'user-data'))});
app.whenReady().then(() => {
 const parent = new BrowserWindow({width:1100,height:760,show:false,webPreferences:{contextIsolation:true,sandbox:false}});
 parent.webContents.setWindowOpenHandler(({url,frameName}) => {
   const options=cthinkWindowOptions(url,frameName);
   return options ? {action:'allow', overrideBrowserWindowOptions:{...options,show:false}} : {action:'deny'};
 });
 parent.loadURL(${JSON.stringify(renderer + '/tests/ux/cthink-studio.fixture.html')});
});
`)
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root })
const failures = []
app.on('window', (page) => page.on('pageerror', (error) => { failures.push(error.message); console.error(error.message) }))
try {
  const nativeLora = await app.evaluate(async ({ dialog }, { root, temp }) => {
    const require = globalThis.testRequire
    const fs = require('node:fs')
    const path = require('node:path')
    const { LoraLibrary } = require(path.join(root, 'dist-electron/simpai/loraLibrary.js'))
    const install = path.join(temp, 'SimpAI_win_dev')
    const loras = path.join(temp, 'SimpleModels/loras/人物')
    fs.mkdirSync(loras, { recursive: true })
    fs.writeFileSync(path.join(loras, 'ink.safetensors'), '')
    fs.copyFileSync(path.join(root, 'build/icon.png'), path.join(loras, 'ink.preview.png'))
    const library = new LoraLibrary(() => install, () => path.join(temp, 'settings'))
    const initial = library.details(['人物/ink.safetensors'])[0]
    const index = library.details(['人物/ink.safetensors'], false)[0]
    const originalDialog = dialog.showOpenDialog
    const pickerPaths = []
    dialog.showOpenDialog = async (options) => { pickerPaths.push(options.defaultPath); return { canceled: false, filePaths: [path.join(root, 'build/icon.png')] } }
    try {
      await library.save({ name: '人物/ink.safetensors', displayName: '水墨人物', chooseImage: true })
      await library.save({ name: '人物/ink.safetensors', chooseImage: true })
      const reopened = new LoraLibrary(() => install, () => path.join(temp, 'settings')).details(['人物/ink.safetensors'])[0]
      return { lightweightCoverIndex: index.hasPreview === true && index.preview === undefined, pickerAlwaysInLoraFolder: pickerPaths.length === 2 && pickerPaths.every((folder) => folder === loras), nativePreview: initial.preview?.startsWith('data:image/png'), savedPreview: reopened.preview?.startsWith('data:image/png'), displayName: reopened.displayName }
    } finally { dialog.showOpenDialog = originalDialog }
  }, { root, temp })
  assert.deepEqual(nativeLora, { lightweightCoverIndex: true, pickerAlwaysInLoraFolder: true, nativePreview: true, savedPreview: true, displayName: '水墨人物' })
  const localCovers = await app.evaluate(({ }, { root, temp }) => {
    const require = globalThis.testRequire
    const fs = require('node:fs'), path = require('node:path')
    const { LoraLibrary, loraRoots, loraPreviewPath } = require(path.join(root, 'dist-electron/simpai/loraLibrary.js'))
    const install = 'D:/SimpAI/SimpAI_win_dev'
    if (!fs.existsSync(install)) return null
    const library = new LoraLibrary(() => install, () => path.join(temp, 'cover-audit'))
    const records = []
    for (const folder of loraRoots(install)) {
      const visit = (dir) => { if (!fs.existsSync(dir)) return; for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, entry.name)
        if (entry.isDirectory()) visit(file)
        else if (/\.(safetensors|ckpt|pt|gguf)$/i.test(entry.name)) {
          const name = path.relative(folder, file)
          const preview = loraPreviewPath(file)
          records.push({ name, image: preview || null, dataUrl: preview ? library.details([name])[0].preview : undefined })
        }
      } }
      visit(folder)
    }
    return records
  }, { root, temp })
  if (localCovers) {
    assert.ok(localCovers.filter((row) => row.image).every((row) => row.dataUrl), 'all matched local covers must load')
    fs.mkdirSync(path.join(root, '.artifacts/cthink-studio'), { recursive: true })
    fs.writeFileSync(path.join(root, '.artifacts/cthink-studio/lora-cover-audit.json'), JSON.stringify(localCovers.map(({dataUrl, ...row}) => ({...row, readable: Boolean(dataUrl)})), null, 2))
    console.log('Actual local covers:', localCovers.filter((row) => row.dataUrl).length, '/', localCovers.length)
  }
  const parent = await app.firstWindow()
  parent.setDefaultTimeout(15000)
  console.log('Fixture loaded:', parent.url())
  if (localCovers) {
    const decoded = await parent.evaluate(async (covers) => Promise.all(covers.map(async (cover) => {
      const image = new Image(); image.src = cover.dataUrl; await image.decode(); return image.naturalWidth > 0
    })), localCovers.filter((row) => row.dataUrl))
    assert.ok(decoded.every(Boolean), 'all real WebP covers must render in Chromium')
  }
  parent.on('console', (message) => { if (message.type() === 'error') console.error(message.text()) })
  await parent.getByText('打开 C-Think AI', { exact: true }).first().waitFor()
  const railEntry = parent.getByRole('navigation').getByRole('button', { name: '打开 C-Think AI', exact: true })
  await railEntry.waitFor()
  await parent.getByRole('button', { name: '停止测试服务' }).click()
  await railEntry.waitFor({ state: 'hidden', timeout: 12000 })
  await parent.getByRole('button', { name: '启动测试服务' }).click()
  await railEntry.waitFor({ timeout: 12000 })
  const popupPromise = app.waitForEvent('window')
  await railEntry.click()
  const popup = await popupPromise
  popup.setDefaultTimeout(15000)
  console.log('Native popup opened')
  await popup.getByRole('button', { name: '开始生成', exact: true }).waitFor()
  await railEntry.click()
  assert.equal(app.windows().length, 2)
  assert.equal((await parent.evaluate(() => window.fixtureDebug)).length, 1)
  const spectrum = parent.locator('.cthink-logo__spectrum').first()
  assert.equal(await spectrum.evaluate((node) => getComputedStyle(node).animationDuration), '36s')
  assert.equal(await spectrum.evaluate((node) => getComputedStyle(node).animationTimingFunction), 'linear')
  await parent.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await spectrum.evaluate((node) => getComputedStyle(node).animationName), 'none')
  await parent.emulateMedia({ reducedMotion: 'no-preference' })
  await parent.getByRole('button', { name: '画布操作 0' }).click()
  await parent.getByRole('button', { name: '画布操作 1' }).waitFor()
  await parent.getByRole('button', { name: '模拟节点移出视野' }).click()
  await popup.getByRole('button', { name: '开始生成', exact: true }).waitFor()
  assert.equal(popup.isClosed(), false)
  await parent.getByRole('button', { name: '模拟节点移出视野' }).click()
  const windowState = await app.evaluate(({ BrowserWindow }) => {
    const child = BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'C-Think AI')
    child.setBounds({ x: 120, y: 100, width: 1280, height: 820 })
    return { bounds: child.getBounds(), modal: child.isModal(), movable: child.isMovable() }
  })
  assert.equal(windowState.modal, false)
  assert.equal(windowState.movable, true)
  assert.equal(windowState.bounds.width, 1280)
  console.log('Testing LoRA controls')
  await popup.getByLabel('ink.safetensors 中文名或用途备注').fill('水墨人物')
  await popup.getByText('LoRA · 1 个已选择', { exact: true }).click()
  await popup.getByText('LoRA · 1 个已选择', { exact: true }).click()
  await popup.getByText('水墨人物', { exact: true }).waitFor()
  await popup.getByRole('button', { name: '配置图片', exact: true }).click()
  await popup.getByLabel('LoRA 1 权重', { exact: true }).fill('0.55')
  assert.equal(await popup.getByRole('slider', { name: 'LoRA 1 权重滑块', exact: true }).inputValue(), '0.55')
  await popup.getByRole('slider', { name: 'LoRA 1 权重滑块', exact: true }).press('ArrowRight')
  assert.equal(await popup.getByLabel('LoRA 1 权重', { exact: true }).inputValue(), '0.6')
  const sizes = popup.getByRole('group', { name: '画面尺寸', exact: true })
  const sizeSelect = sizes.getByRole('combobox', { name: '画面尺寸', exact: true })
  assert.equal(await sizeSelect.inputValue(), '1680*720')
  assert.equal(await sizes.locator('details').count(), 0)
  assert.deepEqual(await sizeSelect.locator('option').evaluateAll(options => options.map(option => option.value)), ['1280*720', '720*1280', '1680*720', '1024*1024'])
  await sizeSelect.selectOption('720*1280')
  assert.equal(await sizeSelect.inputValue(), '720*1280')
  await sizeSelect.selectOption('1680*720')
  await popup.getByText('当前选择未检测到缺失文件，无需下载，可以直接生成。', { exact: true }).waitFor()
  await popup.getByRole('button', { name: '添加 LoRA', exact: true }).click()
  await popup.getByText('已配置封面的 LoRA 优先显示', { exact: true }).waitFor()
  assert.equal(await popup.getByRole('button', { name: '下一页', exact: true }).isEnabled(), true)
  // This covered LoRA is 90th in the catalog and must be selectable on page one.
  await popup.getByRole('button', { name: /portrait.*portrait.safetensors/ }).click()
  await popup.getByText('LoRA · 2 个已选择', { exact: true }).waitFor()
  await popup.getByRole('checkbox', { name: '显示缺失模型', exact: true }).check()
  await popup.getByRole('button', { name: /待下载模型/ }).click()
  await popup.getByRole('button', { name: '下载全部缺失模型', exact: true }).click()
  await popup.getByRole('button', { name: '重试下载', exact: true }).waitFor({ timeout: 15000 })
  await popup.getByRole('button', { name: '重试下载', exact: true }).click()
  await popup.getByRole('progressbar', { name: 'missing.safetensors 下载进度' }).waitFor()
  assert.equal(await popup.getByRole('progressbar', { name: 'missing.safetensors 下载进度' }).getAttribute('value'), '35')
  await popup.getByText('模型文件 · 已就绪', { exact: true }).waitFor({ timeout: 15000 })
  const screenshots = path.join(root, '.artifacts/cthink-studio')
  fs.mkdirSync(screenshots, { recursive: true })
  await popup.getByRole('button', { name: /水墨图像模型/ }).click()
  await popup.getByRole('button', { name: '添加 LoRA', exact: true }).click()
  for (const width of [1040, 1280, 1440]) {
    await app.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find((win) => win.getTitle() === 'C-Think AI').setSize(width, 820), width)
    await popup.getByLabel('输入素材的主体', { exact: true }).waitFor()
    await popup.waitForTimeout(150)
    const overflow = await popup.locator('aside').last().evaluate((aside) => {
      const bounds = aside.getBoundingClientRect()
      return { panel: aside.scrollWidth > aside.clientWidth + 1, controls: [...aside.querySelectorAll('input,select,textarea,button')].filter((el) => { const r = el.getBoundingClientRect(); return r.width && (r.right > bounds.right + 1 || r.left < bounds.left - 1) }).map((el) => el.getAttribute('aria-label') || el.textContent) }
    })
    assert.deepEqual(overflow, { panel: false, controls: [] }, 'parameter overflow at width ' + width)
    await popup.screenshot({ path: path.join(screenshots, 'studio-' + width + '.png') })
  }
  await popup.screenshot({ path: path.join(screenshots, 'studio.png') })
  await parent.screenshot({ path: path.join(screenshots, 'navigation.png') })
  assert.equal(/simpai/i.test(await popup.locator('body').innerText()), false)
  await popup.evaluate(() => window.close())
  const reopenedPromise = app.waitForEvent('window')
  await parent.getByText('打开 C-Think AI', { exact: true }).first().click()
  const reopened = await reopenedPromise
  await reopened.getByRole('button', { name: '开始生成', exact: true }).waitFor()
  await reopened.getByText('水墨人物', { exact: true }).first().waitFor()
  await reopened.getByRole('button', { name: '开始生成', exact: true }).click()
  await reopened.evaluate(() => window.close())
  await parent.getByText('画布结果 1', { exact: true }).waitFor()
  const submitted = await parent.evaluate(() => window.fixtureLastRun)
  assert.equal(submitted.preset_node.resolution_config.overrides.aspect_ratio, '1680*720')
  const previewWindowPromise = app.waitForEvent('window')
  await railEntry.click()
  const previewWindow = await previewWindowPromise
  previewWindow.setDefaultTimeout(15000)
  const resultImage = previewWindow.getByRole('button', { name: '双击放大生成图片', exact: true })
  await resultImage.waitFor()
  const originalUrl = await resultImage.locator('img').getAttribute('src')
  await resultImage.dblclick()
  const imageDialog = previewWindow.getByRole('dialog', { name: '生成图片放大预览', exact: true })
  await imageDialog.waitFor()
  assert.equal(await parent.getByRole('dialog', { name: '生成图片放大预览', exact: true }).count(), 0)
  assert.equal(await imageDialog.locator('img').getAttribute('src'), originalUrl)
  const bounds = await imageDialog.boundingBox()
  assert.ok(bounds.width > 1000 && bounds.height > 600)
  await previewWindow.screenshot({ path: path.join(screenshots, 'image-enlarged.png') })
  await previewWindow.keyboard.press('Escape')
  await imageDialog.waitFor({ state: 'hidden' })
  await resultImage.dblclick()
  await imageDialog.locator('img').dblclick()
  await imageDialog.waitFor({ state: 'hidden' })
  await resultImage.focus()
  await previewWindow.keyboard.press('Enter')
  await imageDialog.getByRole('button', { name: '关闭图片放大预览', exact: true }).click()
  await imageDialog.waitFor({ state: 'hidden' })
  // Closing a detached window while its preview is open must not leave keyboard listeners behind.
  await resultImage.dblclick()
  await previewWindow.evaluate(() => window.close())
  const finalWindowPromise = app.waitForEvent('window')
  await railEntry.click()
  const finalWindow = await finalWindowPromise
  await finalWindow.getByRole('button', { name: '双击放大生成图片', exact: true }).dblclick()
  await finalWindow.getByRole('dialog', { name: '生成图片放大预览', exact: true }).waitFor()
  await finalWindow.keyboard.press('Escape')
  await finalWindow.getByRole('dialog', { name: '生成图片放大预览', exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(failures, [])
  console.log('PASS: automatic service entry, window reuse, 36-second gradient, reduced motion, display branding, native cover read/save, concurrent canvas use, virtualization, LoRA selection, downloads, window reopen, generation delivery')
} catch (error) {
  console.error('Renderer errors:', failures)
  for (const page of app.windows()) console.error('Window:', page.url(), (await page.locator('body').innerText().catch(() => '')).slice(0, 1200), await page.evaluate(() => window.fixtureDebug).catch(() => null))
  throw error
} finally {
  await app.close()
}
