// Real renderer components and performance store, isolated from user projects / backend jobs.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-crew-banner-'))
const server = await createServer({ root, cacheDir: path.join(output, 'vite'), configFile: false, appType: 'custom', plugins: [react()],
  optimizeDeps: { entries: [], include: ['react', 'react-dom/client', 'react-dom', 'react-i18next', 'i18next', '@mantine/core', '@tabler/icons-react', 'clsx', 'tailwind-merge', 'zustand', 'zustand/middleware', 'zustand/middleware/immer', 'immer'] },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
server.middlewares.use('/__crew-preview', async (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(await server.transformIndexHtml('/__crew-preview', `<!doctype html><html data-mantine-color-scheme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/tailwind.generated.css"><style>body{margin:0;background:var(--oxlyc-paper);color:var(--oxlyc-ink);font-family:var(--oxlyc-font-sans)}.preview-settings{width:640px;max-width:100%;padding:24px;margin:auto;box-sizing:border-box}</style></head><body><div id="root"></div><script type="module">
import React from 'react';
import {createRoot} from 'react-dom/client';
import {MantineProvider} from '@mantine/core';
import i18n from 'i18next';
import {initReactI18next} from 'react-i18next';
import {resources} from '/src/i18n/resources.ts';
import {AgentWorkBanner} from '/src/workbench/kanban/AgentWorkBanner.tsx';
import {WorkAnimationSection} from '/src/workbench/settings/WorkAnimationSection.tsx';
import {setCanvasPerformanceMode} from '/src/media/canvasPerformanceStore.ts';
import {setWorkDotPreference,useWorkDotPreference} from '/src/ui/animation/workDotMatrixPreference.ts';
import {setDesktopActiveProjectId} from '/src/desktop/activeProject.ts';
import '/src/workbench/workbench.css';
await i18n.use(initReactI18next).init({lng:'zh-CN',resources});
setDesktopActiveProjectId('banner-test');
localStorage.setItem('oxlyc-workbench-last-active-project-v1', 'banner-test');
const roles=['film-director','screenwriter','cinematographer','gaffer','production-designer'];
window.stopped=[];
window.scenario='mixed';
function payload(){return {ok:true,dbMtimeMs:1,fetchedAt:Date.now(),agents:roles.concat(window.scenario==='long'?['custom']:[]).map((assignee,index)=>({
 assignee,displayName:'A very long custom crew member name / 自定义角色名称'.repeat(3),
 status:window.scenario==='idle'?'idle':window.scenario==='long'?'working':['working','working','idle','blocked','done'][index],
 connectivity:'online',projectScope:window.scenario==='long'?'other':'current',
 usage:{inputTokens:87654321,outputTokens:12345678,totalTokens:window.scenario==='idle'?0:window.scenario==='long'?99999999:[12400,8200,0,0,23400][index],deltaTokens:7654321},
 counts:{running:1,blocked:0,pending:0,done:0},tasks:[],
 diagnostic:{phase:index===0?'thinking':'running',events:[]},
})),runUsage:{current:{totalTokens:window.scenario==='long'?499999995:44000},previous:{totalTokens:399999995}}};}
window.oxlycDesktop={kanban:{agentStatus:async()=>payload(),stopTask:async(input)=>{
  window.stopped.push(input)
  await new Promise(resolve=>{window.finishStop=resolve})
  return {ok:true}
}}};
window.preview={performance:setCanvasPerformanceMode,preference:setWorkDotPreference,read:()=>useWorkDotPreference.getState(),language:lng=>i18n.changeLanguage(lng)};
function App(){const [version,setVersion]=React.useState(0);window.refreshBanner=()=>setVersion(v=>v+1);return React.createElement(MantineProvider,{forceColorScheme:'dark'},React.createElement('div',{className:'workbench-shell'},React.createElement(AgentWorkBanner,{key:version}),React.createElement('div',{className:'preview-settings'},React.createElement(WorkAnimationSection))))}
createRoot(document.getElementById('root')).render(React.createElement(App));
</script></body></html>`))
})

let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'msedge' } : {}) })
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1.5 })
  page.setDefaultTimeout(30000)
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__crew-preview`, { waitUntil: 'domcontentloaded', timeout: 60000 })
  await page.getByRole('button', { name: '斜向波纹', exact: true }).waitFor({ timeout: 60000 })
  assert.equal(await page.locator('[data-motion-style]:not([data-motion-style="custom"])').count(), 11)
  const strip = page.locator('.agent-banner__strip')
  await page.waitForFunction(() => document.querySelector('.agent-banner__strip')?.textContent.includes('思考中')).catch(async error => {
    console.error(await page.locator('body').innerText()); throw error
  })
  assert.match(await strip.textContent(), /12.4K/)
  assert.match(await strip.textContent(), /空闲/)
  assert.match(await strip.textContent(), /出错/)
  // Both active roles animate without hover. Idle and terminal roles stay still.
  assert.equal(await strip.locator('[data-animated="true"]').count(), 2)
  const director = strip.getByRole('button', { name: /导演 思考中/ })
  assert.equal(await director.locator('.work-dot-matrix').getAttribute('width'), '20')
  await director.hover()
  assert.equal(await strip.locator('[data-animated="true"]').count(), 2)
  assert.ok(await strip.evaluate(el => el.getAnimations({ subtree: true }).length) > 0)
  await page.locator('.agent-banner').screenshot({ path: path.join(output, 'banner.png') })
  await page.locator('.preview-settings').screenshot({ path: path.join(output, 'settings.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await page.locator('.agent-banner').screenshot({ path: path.join(output, 'banner-light.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'))

  // Explicit details expand outside the single-line strip; stop remains directly available.
  await strip.getByRole('button', { name: /导演 思考中/ }).click()
  assert.equal(await page.locator('.agent-banner__details').getByText('导演 · 工作详情', { exact: true }).count(), 1)
  assert.equal(await strip.locator('.order-last').count(), 0)
  const stop = strip.getByRole('button', { name: '导演 · 停止任务', exact: true })
  const beforeStop = await stop.boundingBox()
  await stop.click()
  await stop.locator('.work-dot-matrix[data-animated="true"][width="16"]').waitFor()
  assert.equal(await director.locator('.work-dot-matrix').getAttribute('data-animated'), 'false')
  assert.deepEqual(await stop.boundingBox(), beforeStop, 'Stopping must keep the button in place')
  assert.equal(await page.evaluate(() => window.stopped[0].assignee), 'film-director')
  await page.evaluate(() => window.finishStop())
  await stop.locator('.work-dot-matrix').waitFor({ state: 'detached' })
  await strip.getByRole('button', { name: /导演 思考中/ }).click()

  // Performance mode removes CSS animation names, not just visual opacity.
  await page.evaluate(() => window.preview.performance(true))
  await page.waitForFunction(() => document.querySelectorAll('.work-dot-matrix[data-animated="true"]').length === 0)
  assert.equal(await page.locator('body').evaluate(el => el.getAnimations({ subtree: true }).filter(animation => animation.effect?.target?.closest('.work-dot-matrix')).length), 0)
  await page.evaluate(() => window.preview.performance(false))
  await page.waitForFunction(() => document.querySelectorAll('.work-dot-matrix[data-animated="true"]').length > 0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await strip.evaluate(el => el.getAnimations({ subtree: true }).filter(animation => animation.effect?.target?.closest('.work-dot-matrix')).length), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })

  // Custom pixel editor, shape, speed, persistence, and global off switch.
  await page.locator('[data-motion-style="heart"]').click()
  await director.locator('[data-pattern="heart"]').waitFor()
  await page.getByRole('button', { name: '绘制你的点阵', exact: true }).click()
  await page.getByRole('button', { name: '清空图案', exact: true }).click()
  await director.locator('[data-pattern="wave"]').waitFor()
  await page.getByRole('button', { name: '第 3 行，第 3 列', exact: true }).click()
  await director.locator('[data-pattern="custom"] circle').waitFor()
  await page.getByRole('button', { name: '方点', exact: true }).click()
  const speed = page.getByLabel('播放速度', { exact: true })
  await speed.focus()
  await page.keyboard.press('Home')
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  const saved = await page.evaluate(() => window.preview.read())
  assert.equal(saved.customPattern, '0000000000001000000000000')
  assert.equal(saved.shape, 'square')
  assert.equal(saved.speed, 1.5)
  await page.reload()
  await page.getByRole('button', { name: '第 3 行，第 3 列', exact: true }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.preview.read()), saved)
  await page.getByRole('switch', { name: '播放工作动画' }).focus()
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelectorAll('.work-dot-matrix[data-animated="true"]').length === 0)
  await page.getByRole('button', { name: '恢复默认', exact: true }).click()
  assert.equal((await page.evaluate(() => window.preview.read())).customPattern, saved.customPattern)
  await director.locator('[data-pattern="wave"]').waitFor()

  // Worst-case names, all roles working, huge counts, English labels, narrow windows.
  await page.evaluate(() => { window.scenario = 'long'; window.refreshBanner() })
  await page.waitForFunction(() => document.querySelectorAll('.agent-banner__role').length === 7)
  assert.match(await strip.textContent(), /100M/)
  for (const width of [1440, 1024, 640]) {
    await page.setViewportSize({ width, height: 1000 })
    const layout = await strip.evaluate(el => ({
      heights: [...el.children].map(child => child.getBoundingClientRect().top),
      scroll: el.scrollWidth, width: el.clientWidth,
      lines: [...el.querySelectorAll('button')].map(button => button.scrollHeight),
      wrap: getComputedStyle(el).flexWrap,
    }))
    assert.equal(layout.wrap, 'nowrap')
    assert.ok(Math.max(...layout.heights) - Math.min(...layout.heights) < 12)
    assert.ok(Math.max(...layout.lines) < 36)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  await page.evaluate(() => window.preview.language('en'))
  await page.getByRole('button', { name: 'Wave', exact: true }).waitFor()
  assert.equal(await strip.evaluate(el => getComputedStyle(el).whiteSpace), 'nowrap')
  await strip.screenshot({ path: path.join(output, 'narrow.png') })
  await page.evaluate(() => { window.scenario = 'idle'; window.refreshBanner() })
  await page.waitForFunction(() => document.querySelectorAll('.agent-banner__role').length === 6)
  assert.equal(await strip.locator('.work-dot-matrix').count(), 0)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ output, checks: 'Single row, long names, K counts, details, stop, eleven presets, custom persistence, performance mode, reduced motion, idle and English passed.' }))
} finally {
  await browser?.close()
  await server.close()
}
