import assert from 'node:assert/strict'

// Size is the sum of the actual installed, minified JS files read by this renderer.
// An absolute budget catches eager transitive dependencies even if chunk names change.
const libraryBudget = 1_950_000
const localeChunk = /^locale-(?:zh-CN|en)-/

export function checkInitialScripts({ resources, jsBytes }) {
  const deferred = /^(?:ProjectWorkbench|SettingsDialog|GenerationCanvas|TaskCenterPanelContent|DramaWorkspace|CanvasAssistantPanel|three-vendor|workbench-icons|AssetBrowserPanel)-/
  assert.deepEqual(resources.filter(file => deferred.test(file)), [], 'Project or settings code loaded on startup')
  assert.equal(resources.filter(file => localeChunk.test(file)).length, 1, 'Expected only the current language')
  assert.ok(jsBytes <= libraryBudget, `Empty library loaded ${jsBytes} JS bytes (budget ${libraryBudget})`)
}

// Cumulative JS, including the library. Verification also visits settings and both languages.
export function checkTextCanvasScripts({ canvasScripts, canvasJsBytes }, direct) {
  const deferred = /^(?:three-vendor|DramaWorkspace|CanvasAssistantPanel|TaskCenterPanelContent|AssetBrowserPanel)-/
  const maxFiles = direct ? 120 : 125
  const maxBytes = direct ? 4_400_000 : 4_800_000
  assert.ok(canvasScripts.some(file => file.startsWith('GenerationCanvas-')), 'Canvas scripts missing')
  assert.deepEqual(canvasScripts.filter(file => deferred.test(file)), [], 'Unopened feature loaded on the text canvas')
  assert.ok(canvasScripts.length <= maxFiles, `Read ${canvasScripts.length} JS files (budget ${maxFiles})`)
  assert.ok(canvasJsBytes <= maxBytes, `Read ${canvasJsBytes} JS bytes (budget ${maxBytes})`)
}

// Electron reports KiB. Keep all processes from one snapshot, including non-window renderers.
export function privateMemoryMiB(processes) {
  if (!processes.length || processes.some(item => !Number.isFinite(item.privateBytes))) return null
  const totals = {}
  for (const item of processes) {
    const key = item.mainRenderer ? 'mainRenderer' : item.type === 'Utility' && item.serviceName
      ? 'Utility/' + item.serviceName : item.type
    totals[key] = (totals[key] ?? 0) + item.privateBytes / 1024
  }
  return totals
}

export async function checkLanguageSwitch(page, scripts) {
  // Fresh profiles follow the OS. The benchmark's existing-project fixture selects Chinese.
  for (const locale of ['en', 'zh-CN']) {
    const button = page.locator(`[data-settings-locale="${locale}"]`)
    await button.click()
    await page.waitForFunction(value =>
      document.documentElement.lang === value && localStorage.getItem('oxlyc:locale:v1') === value &&
      document.querySelector('[data-settings-locale="' + value + '"]')?.getAttribute('aria-pressed') === 'true', locale)
  }
  const modules = await scripts()
  assert.ok(modules.some(file => file.startsWith('SettingsDialog-')))
  assert.equal(modules.filter(file => localeChunk.test(file)).length, 2)
  assert.ok(!modules.some(file => file.startsWith('ProjectWorkbench-')), 'Settings opened the project workbench')
}

export async function checkTaskDetails(page, scripts) {
  const trigger = page.locator('[data-task-center-trigger]')
  const panel = page.locator('[data-oxlyc-right-panel="tasks"]')
  const loaded = async () => (await scripts()).some(file => file.startsWith('TaskCenterPanelContent-'))
  assert.ok((await scripts()).some(file => file.startsWith('ProjectWorkbench-')))
  assert.equal(await loaded(), false, 'Task details loaded before opening the panel')
  for (let attempt = 0; attempt < 2; attempt++) {
    await trigger.click()
    await panel.getByText('没有在跑的任务', { exact: false }).waitFor()
    assert.ok(await loaded())
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
}
