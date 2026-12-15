// Real Electron settings and project creation, with isolated storage and only the native picker simulated.
import { _electron as electron } from 'playwright'
import { expect } from 'playwright/test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const outDir = path.join(repoRoot, '.artifacts/project-location-settings')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-project-location-walk-'))
const documents = path.join(temp, 'documents')
const defaultRoot = path.join(documents, 'oxlyc Projects')
const customRoot = path.join(temp, '默认项目位置')
const otherRoot = path.join(temp, 'One project only')
for (const folder of [outDir, documents, customRoot, otherRoot]) fs.mkdirSync(folder, { recursive: true })

// Scope Documents before the main process starts discovery, even on a fresh installation.
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const { app, BrowserWindow, dialog } = require('electron')",
  'app.setAppPath(' + JSON.stringify(repoRoot) + ')',
  "app.setPath('documents', " + JSON.stringify(documents) + ')',
  "app.commandLine.appendSwitch('disable-background-timer-throttling')",
  "app.commandLine.appendSwitch('disable-renderer-backgrounding')",
  'BrowserWindow.prototype.show = function() {}',
  "app.on('browser-window-created', (_, win) => win.hide())",
  'globalThis.picker = { calls: [], next: null }',
  'dialog.showOpenDialog = async (...args) => {',
  '  const folder = picker.next',
  '  picker.next = null',
  '  picker.calls.push(args.at(-1).defaultPath)',
  '  return { canceled: !folder, filePaths: folder ? [folder] : [] }',
  '}',
  'require(' + JSON.stringify(path.join(repoRoot, 'dist-electron/entry.js')) + ')',
].join('\n'))

const env = {
  ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
}
for (const key of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_PROJECTS_DIR',
  'OXLYC_DEFAULT_PROJECTS_DIR', 'OXLYC_CANVAS_EDITION']) delete env[key]

let app, page
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: repoRoot, env })
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.waitForURL(url => url.protocol === 'file:' && url.pathname.endsWith('/index.html'), { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'light')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  const library = page.locator('.oxlyc-library-page')
  const workbench = page.locator('.workbench-shell__body[aria-busy="false"]')
  const sidebar = page.getByRole('complementary', { name: /^(项目资源管理器|Project resource explorer)$/ })
  const goHome = () => sidebar.getByRole('button', { name: /^(项目库|Projects)$/ }).click()
  const openSettings = () => sidebar.getByRole('button', { name: /^(设置|Settings)$/ }).click()
  const settings = page.getByRole('dialog', { name: /^(设置|Settings)$/ })
  const section = settings.locator('[data-settings-project-location]')
  const setting = section.locator('[data-project-location-path]')
  const dialog = page.getByRole('dialog', { name: /^(新建空白项目|New blank project)$/ }).filter({ has: page.locator('[data-new-project-dialog]') })
  const field = dialog.getByRole('textbox')
  const parent = dialog.locator('[data-project-parent]')
  const change = dialog.locator('[data-change-project-parent]')
  const pick = folder => app.evaluate((_, value) => { globalThis.picker.next = value }, folder)
  const calls = () => app.evaluate(() => globalThis.picker.calls)
  const readProject = dir => JSON.parse(fs.readFileSync(path.join(dir, '.oxlyc/project.json'), 'utf8'))
  async function begin(root, name) {
    await library.getByRole('button', { name: /新建空白项目|New blank project/ }).click()
    await expect(parent).toHaveText(root)
    await field.fill(name)
  }
  async function create(dir, byButton = false) {
    if (byButton) await dialog.getByRole('button', { name: /^(创建|Create)$/ }).click()
    else await field.press('Enter')
    await dialog.waitFor({ state: 'detached' })
    const record = readProject(dir)
    assert.equal(record.name, path.basename(dir))
    assert.ok(fs.existsSync(path.join(dir, '.oxlyc/media-layout.json')))
    await page.waitForURL(url => url.hash.includes(record.id))
    await workbench.waitFor()
    return record.id
  }

  await begin(defaultRoot, '首次新建')
  await dialog.screenshot({ path: path.join(outDir, 'new-project-zh.png') })
  await create(path.join(defaultRoot, '首次新建'))
  assert.deepEqual(await calls(), [], 'Default creation never asks for a folder')

  await openSettings()
  await expect(setting).toHaveText(defaultRoot)
  await pick(customRoot)
  await section.getByRole('button', { name: /更改/ }).click()
  await expect(setting).toHaveText(customRoot)
  await expect(section.getByRole('button')).toHaveCount(3)
  await expect(settings).not.toContainText('稍后支持')
  await settings.screenshot({ path: path.join(outDir, '01-project-location-light.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'))
  await settings.screenshot({ path: path.join(outDir, '02-project-location-dark.png') })
  await settings.getByRole('button', { name: '关闭', exact: true }).click()
  await page.evaluate(() => localStorage.setItem('oxlyc:locale:v1', 'en'))
  await page.reload()
  await workbench.waitFor()
  await openSettings()
  await expect(setting).toHaveText(customRoot)
  for (const text of ['Default location for new projects', 'Change', 'Open folder', 'Restore default']) {
    await expect(section).toContainText(text)
  }
  await settings.getByRole('button', { name: 'Close', exact: true }).click()

  await goHome()
  await begin(customRoot, 'Cancelled')
  await field.fill('   ')
  await expect(dialog.getByRole('button', { name: 'Create', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(fs.readdirSync(customRoot), [])
  await begin(customRoot, 'Temporary')
  // A disconnected drive or invalid default must not silently redirect the project.
  fs.rmdirSync(customRoot)
  fs.writeFileSync(customRoot, 'not a folder')
  await field.press('Enter')
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(field).toHaveValue('Temporary')
  assert.equal(fs.readFileSync(customRoot, 'utf8'), 'not a folder')
  fs.unlinkSync(customRoot)
  fs.mkdirSync(customRoot)
  await change.click()
  await expect(change).toBeEnabled()
  await expect(field).toHaveValue('Temporary')
  await expect(parent).toHaveText(customRoot)
  await pick(otherRoot)
  await change.click()
  await expect(parent).toHaveText(otherRoot)
  await expect(field).toHaveValue('Temporary')
  await assert.rejects(page.evaluate(rootPath => window.oxlycDesktop.workspace.openFolder({ rootPath }), otherRoot),
    /native picker/, 'Choosing a parent does not allow opening it as a project')
  await dialog.screenshot({ path: path.join(outDir, 'new-project-en.png') })
  await create(path.join(otherRoot, 'Temporary'), true)
  assert.deepEqual(await calls(), [defaultRoot, customRoot, customRoot], 'Both one-off pickers start at the custom root')
  await assert.rejects(page.evaluate(parentPath => window.oxlycDesktop.projects.create({ name: 'Reuse', parentPath }), otherRoot),
    /目录选择器/, 'The picker grants access for only one creation')
  assert.equal(fs.existsSync(path.join(otherRoot, 'Reuse')), false)

  const customDir = path.join(customRoot, 'Project')
  await goHome()
  await begin(customRoot, 'Project')
  const original = await create(customDir)
  await goHome()
  await begin(customRoot, 'Project')
  const copy = await create(customDir + '(1)')
  assert.notEqual(copy, original)
  assert.equal(readProject(customDir).id, original, 'The existing project was not overwritten')

  await openSettings()
  await expect(setting).toHaveText(customRoot)
  await section.getByRole('button', { name: 'Restore default' }).click()
  await expect(setting).toHaveText(defaultRoot)
  await expect(section.getByRole('button')).toHaveCount(2)
  await settings.getByRole('button', { name: 'Close', exact: true }).click()
  await goHome()
  await begin(defaultRoot, 'Restored')
  await create(path.join(defaultRoot, 'Restored'))
  assert.equal((await calls()).length, 3)
  assert.equal(readProject(customDir).id, original)

  await page.evaluate(() => { location.hash = '/studio' })
  await page.reload()
  const card = library.locator('[data-project-card]').filter({ has: page.getByText('Project', { exact: true }) })
  await card.locator('.library-project-cover').click()
  await page.waitForURL(url => url.hash.includes(original))
  await workbench.waitFor()
  console.log('PASS project location, custom and default creation, cancellation, one-off folder, name collision and reopening after reset')
} catch (error) {
  await page?.screenshot({ path: path.join(outDir, '99-failure.png'), timeout: 5000 }).catch(() => {})
  throw error
} finally {
  await app?.close().catch(() => {})
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
}
