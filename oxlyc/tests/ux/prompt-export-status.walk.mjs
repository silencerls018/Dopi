// 提示词落盘状态真实走查：隔离 Electron + 项目 + 账本，验证工作台横幅能展示
// 项目主副本与桌面副本的真实已保存路径。全程不调用模型、不消耗额度。
// 用法：pnpm run build && node tests/ux/prompt-export-status.walk.mjs
import { _electron as electron } from 'playwright'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-prompt-export-walk-'))
const userDataDir = path.join(tempRoot, 'user-data')
const projectsDir = path.join(tempRoot, 'projects')
const desktopDir = path.join(tempRoot, 'Desktop')
const shotsDir = path.join(repoRoot, 'tests', 'ux', 'shots', 'prompt-export-status')
for (const directory of [userDataDir, projectsDir, desktopDir, shotsDir]) {
  fs.mkdirSync(directory, { recursive: true })
}

const now = Date.now()
const projectId = 'walk-prompt-export-0001'
const projectRoot = path.join(projectsDir, '提示词落盘走查')
const projectMetaDir = path.join(projectRoot, '.oxlyc')
const projectPromptPath = path.join(projectMetaDir, 'prompts', '夜班电车', '最终提示词-t_walk_final.txt')
const desktopPromptPath = path.join(desktopDir, '夜班电车', '最终提示词-t_walk_final.txt')
const prompt = '雨夜的末班电车缓慢进站，冷青月台灯映出人物克制的呼吸与湿润倒影，镜头平稳推进。'
const sha256 = crypto.createHash('sha256').update(prompt, 'utf8').digest('hex')

for (const filePath of [projectPromptPath, desktopPromptPath]) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, prompt, 'utf8')
}

const project = {
  id: projectId,
  name: '提示词落盘走查',
  version: 2,
  createdAt: now,
  updatedAt: now,
  savedAt: now,
  revision: 1,
  lastKnownRootPath: projectRoot,
  payload: {
    workbenchDocument: { version: 1, title: '夜班电车', contentJson: { type: 'doc', content: [] } },
    generationCanvas: { nodes: [], edges: [], selectedNodeIds: [], groups: [] },
    timeline: null,
  },
}
fs.mkdirSync(projectMetaDir, { recursive: true })
fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify(project, null, 2), 'utf8')
fs.writeFileSync(path.join(projectMetaDir, 'project.json'), JSON.stringify(project, null, 2), 'utf8')

const ledger = {
  schema: 'prompt-export-ledger/v2',
  updatedAt: now,
  entries: [
    {
      boardId: 'walk-board',
      taskId: 't_walk_final',
      projectId,
      sessionId: `oxlyc:role:${projectId}:film-director:creation:walk`,
      resultHash: sha256,
      state: 'complete',
      destinations: {
        project: { path: projectPromptPath, status: 'written', sha256, updatedAt: now },
        desktop: { path: desktopPromptPath, status: 'written', sha256, updatedAt: now },
      },
      attempts: 0,
      updatedAt: now,
    },
  ],
}
fs.writeFileSync(path.join(userDataDir, 'prompt-export-ledger-v1.json'), JSON.stringify(ledger, null, 2), 'utf8')

const app = await electron.launch({
  executablePath: require('electron'),
  args: ['.', `--user-data-dir=${userDataDir}`],
  cwd: repoRoot,
  env: {
    ...process.env,
    OXLYC_E2E: '1',
    OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
    OXLYC_ELECTRON_USER_DATA_DIR: userDataDir,
    OXLYC_SETTINGS_DIR: userDataDir,
    OXLYC_PROJECTS_DIR: projectsDir,
  },
})

function assert(condition, label) {
  if (!condition) throw new Error(`PROMPT EXPORT WALK FAIL: ${label}`)
  console.log(`  ✓ ${label}`)
}

try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await win.evaluate(() => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) {
      window.localStorage.setItem(key, 'seen')
    }
  })
  await win.reload()
  await win.waitForTimeout(1_500)

  const projectCard = win.locator('[data-project-card="true"]', { hasText: '提示词落盘走查' }).first()
  await projectCard.waitFor({ state: 'visible', timeout: 8_000 })
  await projectCard.click()
  await win.waitForURL(/projectId=walk-prompt-export-0001/, { timeout: 8_000 })
  assert(/projectId=walk-prompt-export-0001/.test(win.url()), '已进入隔离走查项目')

  const crewStatus = win.getByRole('status', { name: '剧组工作' })
  const statusButton = crewStatus.getByRole('button', { name: /^提示词落盘/ }).first()
  await statusButton.waitFor({ state: 'visible', timeout: 12_000 })
  const statusText = (await statusButton.textContent()) ?? ''
  console.log(`  · 中文落盘状态：${statusText.trim()}`)
  assert(statusText.includes('已保存'), '落盘状态显示已保存')
  const bannerBefore = await crewStatus.boundingBox()
  assert(await crewStatus.getByText('分镜师', { exact: true }).isVisible(), '分镜师已在角色状态栏中')
  await statusButton.click()
  const bannerAfter = await crewStatus.boundingBox()
  assert(bannerBefore.height === bannerAfter.height, '展开详情不会改变状态栏高度或挤压画布')
  assert(await win.locator('body > .agent-banner__details').evaluate(el => getComputedStyle(el).position === 'fixed'), '详情直接覆盖页面，不参与布局')
  assert(await win.locator('body > .agent-banner__details > div').evaluate(el => !['rgba(0, 0, 0, 0)', 'transparent'].includes(getComputedStyle(el).backgroundColor)), '浮层继承主题且背景不透明')

  const projectPathText = win.getByText(projectPromptPath, { exact: true })
  const desktopPathText = win.getByText(desktopPromptPath, { exact: true })
  await projectPathText.waitFor({ state: 'visible', timeout: 5_000 })
  await desktopPathText.waitFor({ state: 'visible', timeout: 5_000 })
  assert(await projectPathText.isVisible(), '项目主副本路径可见')
  assert(await desktopPathText.isVisible(), '桌面副本路径可见')
  assert(fs.readFileSync(projectPromptPath, 'utf8') === prompt, '项目主副本内容与中文提示词一致')
  assert(fs.readFileSync(desktopPromptPath, 'utf8') === prompt, '桌面副本内容与中文提示词一致')

  const zhScreenshotPath = path.join(shotsDir, 'prompt-export-status-saved-zh-CN.png')
  await win.screenshot({ path: zhScreenshotPath, fullPage: true })
  await win.keyboard.press('Escape')
  assert(await win.locator('.agent-banner__details').count() === 0, 'Escape 关闭浮层')
  await crewStatus.getByRole('button', { name: /分镜师/ }).first().click()
  assert(await win.locator('body > .agent-banner__details').count() === 1, '分镜师复用同一个工作详情浮层')
  await win.keyboard.press('Escape')

  await win.evaluate(() => {
    window.localStorage.setItem('oxlyc:locale:v1', 'en')
  })
  await win.reload()
  const englishStatusButton = win
    .getByRole('status', { name: 'Crew status' })
    .getByRole('button', { name: /^Prompt files/ })
    .first()
  await englishStatusButton.waitFor({ state: 'visible', timeout: 12_000 })
  assert((await englishStatusButton.textContent())?.includes('saved'), 'English status shows saved')
  assert((await win.evaluate(() => document.documentElement.lang)) === 'en', 'English locale persists after reload')
  // Reload can restore the workbench while its draggable title bar is still settling.
  // Exercise the button's real keyboard activation instead of racing that transient hit area.
  await englishStatusButton.focus()
  await englishStatusButton.press('Enter')
  await win.getByText(projectPromptPath, { exact: true }).waitFor({ state: 'visible', timeout: 5_000 })
  await win.getByText(desktopPromptPath, { exact: true }).waitFor({ state: 'visible', timeout: 5_000 })
  const enScreenshotPath = path.join(shotsDir, 'prompt-export-status-saved-en.png')
  await win.screenshot({ path: enScreenshotPath, fullPage: true })

  console.log(`PROMPT EXPORT WALK PASS: ${zhScreenshotPath}`)
  console.log(`PROMPT EXPORT WALK PASS: ${enScreenshotPath}`)
} finally {
  const closed = await Promise.race([
    app
      .close()
      .then(() => true)
      .catch(() => false),
    new Promise((resolve) => setTimeout(() => resolve(false), 8_000)),
  ])
  if (!closed) app.process().kill('SIGKILL')
  fs.rmSync(tempRoot, { recursive: true, force: true })
}
