// Exercise the real shared glyphs and generation overlays without submitting jobs.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-hover-dots-'))
const server = await createServer({ root, cacheDir: path.join(output, 'vite'), configFile: false, appType: 'custom', plugins: [react()],
  optimizeDeps: { entries: [], include: ['react', 'react-dom/client', 'react-dom', 'react-i18next', 'i18next', '@mantine/core', '@mantine/modals', '@tabler/icons-react', 'clsx', 'tailwind-merge', 'zustand', 'zustand/middleware', 'zustand/middleware/immer', 'immer'] },
  server: { host: '127.0.0.1', port: 0, hmr: false, watch: null },
})
server.middlewares.use('/__hover-dots', async (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(await server.transformIndexHtml('/__hover-dots', `<!doctype html><html data-mantine-color-scheme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/tailwind.generated.css"><style>
body{margin:0;background:var(--oxlyc-paper);color:var(--oxlyc-ink);font-family:var(--oxlyc-font-sans)}main{max-width:880px;margin:56px auto}h1{font-size:22px;margin-bottom:12px}p{opacity:.6;font-size:13px;margin-bottom:32px}.actions{display:flex;gap:18px;align-items:center;margin:24px 0}.action{display:flex;align-items:center;gap:10px;background:var(--oxlyc-ink-05);border:1px solid var(--oxlyc-ink-20);border-radius:24px;padding:12px 18px}.action:disabled{opacity:.35}.node{position:relative;width:250px;height:170px;border:1px solid var(--oxlyc-ink-20);border-radius:16px;overflow:hidden}.nodes{display:flex;gap:24px}.preview-label{padding:14px;font-size:12px;opacity:.65}.standalone{display:flex;gap:16px;margin:32px 0;align-items:center}
</style></head><body><div id="root"></div><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import i18n from '/src/i18n/index.ts';
import {SemanticDotIcon} from '/src/ui/animation/SemanticDotIcon.tsx';
import {WorkDotMatrix} from '/src/ui/animation/WorkDotMatrix.tsx';
import {GeneratingOverlay,PendingGenerationPlaceholder} from '/src/workbench/generationCanvas/nodes/render/CardCommon.tsx';
import {setCanvasPerformanceMode} from '/src/media/canvasPerformanceStore.ts';
import {setWorkDotPreference} from '/src/ui/animation/workDotMatrixPreference.ts';
await i18n.changeLanguage('zh-CN');
window.performanceMode=v=>flushSync(()=>setCanvasPerformanceMode(v));window.preference=v=>flushSync(()=>setWorkDotPreference(v));
const el=React.createElement;const labels={coffee:'等待',rocket:'生成',connect:'智能连线',download:'下载',done:'完成'};
function App(){const [percent,setPercent]=React.useState(37);window.setPercent=v=>flushSync(()=>setPercent(v));return el('main',{},
 el('h1',{},'点阵 · 任务状态自动播放'),el('p',{},'任务等待持续播放，普通按钮悬停才动；性能模式下保持静态。'),
 el('div',{className:'actions'},Object.entries(labels).map(([kind,label])=>el('button',{key:kind,className:'action','data-action':kind},el(SemanticDotIcon,{kind,size:24}),label))),
 el('div',{className:'nodes'},el('div',{className:'node',id:'waiting'},el('div',{className:'preview-label'},'等待上游'),el(PendingGenerationPlaceholder,{selected:false,needsFirstFrame:true,waitingUpstream:true})),
 el('div',{className:'node',id:'generating'},el(GeneratingOverlay,{message:'正在生成画面'})),
 el('div',{className:'node',id:'progress'},el(GeneratingOverlay,{percent,message:percent+'%'}))),
 el('div',{className:'standalone'},el(WorkDotMatrix,{size:28}),el('span',{},'剧组正在工作'),
 el('button',{className:'action',disabled:true,id:'disabled'},el(SemanticDotIcon,{kind:'rocket'}),'不可生成')),
 el('div',{className:'node',id:'downloading'},el(GeneratingOverlay,{download:true,message:'正在保存到项目'})))}
createRoot(document.getElementById('root')).render(el(App));
</script></body></html>`))
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'msedge' } : {}) })
  const page = await browser.newPage({ viewport: { width: 1040, height: 800 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__hover-dots`)
  await page.locator('[data-action="rocket"]').waitFor({ timeout: 60000 })
  const animations = (scope = '.semantic-dot-icon, .work-dot-matrix') => page.evaluate(scope => document.getAnimations().filter(a => a.effect?.target?.closest(scope)).length, scope)
  const actionAnimations = () => animations('[data-action], #disabled, .work-dot-matrix')
  const litDots = icon => icon.locator('.semantic-dot-icon__pixel').evaluateAll(dots => dots.map(dot => getComputedStyle(dot).opacity))
  assert.equal(await actionAnimations(), 0)
  assert.ok(await animations('#generating') > 0)
  assert.ok(await animations('#downloading') > 0)
  for (const kind of ['coffee', 'rocket', 'connect', 'download', 'done']) {
    const control = page.locator(`[data-action="${kind}"]`)
    const icon = control.locator('svg')
    const rest = await litDots(icon)
    assert.ok(rest.includes('1'))
    await control.hover()
    await page.waitForFunction(() => document.querySelectorAll('[data-action] [data-animated="true"]').length === 1)
    assert.ok(await actionAnimations() > 0)
    if (kind === 'done') {
      await page.waitForTimeout(1350)
      assert.equal(await actionAnimations(), 0) // Completion assembles once, then stays complete.
      assert.deepEqual(await litDots(icon), rest)
    }
    await page.mouse.move(5, 5)
    await page.waitForFunction(() => document.querySelectorAll('[data-action] [data-animated="true"]').length === 0)
    assert.equal(await actionAnimations(), 0)
    assert.deepEqual(await litDots(icon), rest)
  }
  // Loading must advance without hovering, including when the pointer leaves the node.
  const loading = page.locator('#generating .semantic-dot-icon')
  await page.locator('#generating').hover({ position: { x: 10, y: 10 } })
  const firstTime = await loading.evaluate(svg => svg.getAnimations({ subtree: true })[0].currentTime)
  await page.mouse.move(5, 5)
  await page.waitForTimeout(160)
  const nextTime = await loading.evaluate(svg => svg.getAnimations({ subtree: true })[0].currentTime)
  assert.ok(nextTime > firstTime)
  await page.waitForFunction(() => document.querySelector('#generating svg').dataset.animated === 'true')
  assert.ok(await animations() > 0)
  // Preserve the original four designs and the colored, staggered heart assembly.
  assert.deepEqual(await loading.locator('[data-expression]').evaluateAll(groups => groups.slice(0, 4).map(g => g.dataset.expression)), ['smile', 'wink', 'surprise', 'heart'])
  assert.equal(await loading.locator('[data-expression]').count(), 6)
  assert.ok(await loading.locator('.oxlyc-loading-mark__grid circle').count() > 25)
  const heart = loading.locator('[data-expression="heart"] .oxlyc-loading-mark__emoji-dot')
  const delays = await heart.evaluateAll(dots => dots.map(dot => parseFloat(getComputedStyle(dot).animationDelay)))
  assert.equal(delays[0], 4.8)
  assert.ok(delays.at(-1) > 5.2)
  await loading.evaluate(svg => svg.getAnimations({ subtree: true }).forEach(animation => { animation.pause(); animation.currentTime = 5500 }))
  const heartPaint = await heart.evaluateAll(dots => dots.map(dot => ({ fill: getComputedStyle(dot).fill, opacity: Number(getComputedStyle(dot).opacity) })))
  assert.ok(heartPaint.every(dot => dot.opacity === 1))
  assert.equal(new Set(heartPaint.map(dot => dot.fill)).size, 2)
  const loadingMarkStyle = await loading.locator('..').getAttribute('style')
  await page.locator('#generating').evaluate(node => Object.assign(node.style, { position: 'fixed', left: '40px', top: '40px', width: '300px', height: '300px', zIndex: '9999', background: 'var(--oxlyc-paper)' }))
  await loading.locator('..').evaluate(mark => { mark.style.width = '160px'; mark.style.height = '160px' })
  await loading.evaluate(svg => { svg.style.width = '160px'; svg.style.height = '160px' })
  await loading.hover()
  await page.waitForFunction(() => document.querySelector('#generating svg').dataset.animated === 'true')
  await loading.evaluate(svg => svg.getAnimations({ subtree: true }).forEach(animation => { animation.pause(); animation.currentTime = 5500 }))
  await loading.screenshot({ path: path.join(output, 'restored-heart.png') })
  await loading.evaluate(svg => { svg.style.removeProperty('width'); svg.style.removeProperty('height') })
  await loading.locator('..').evaluate((mark, style) => mark.setAttribute('style', style), loadingMarkStyle)
  await page.locator('#generating').evaluate(node => node.removeAttribute('style'))
  await page.evaluate(() => window.performanceMode(true))
  assert.equal(await animations(), 0)
  assert.ok(await loading.isVisible())
  const assertStaticHeart = async () => {
    assert.equal(await heart.evaluateAll(dots => dots.every(dot => getComputedStyle(dot).opacity === '1')), true)
    assert.equal(await loading.locator('[data-expression]:not([data-expression="heart"]) .oxlyc-loading-mark__emoji-dot').evaluateAll(dots => dots.every(dot => getComputedStyle(dot).opacity === '0')), true)
  }
  await assertStaticHeart()
  // Real progress continues while decorative motion is disabled.
  await page.evaluate(() => window.setPercent(82))
  assert.match(await page.locator('#progress').textContent(), /82%/)
  await page.evaluate(() => window.setPercent(0))
  assert.equal(await page.locator('#progress .oxlyc-loading-mark').count(), 0)
  assert.match(await page.locator('#progress').textContent(), /0%/)
  await page.evaluate(() => window.setPercent(82))
  await page.locator('[data-action="rocket"]').hover()
  assert.equal(await animations(), 0)
  await page.evaluate(() => window.performanceMode(false))
  await page.waitForFunction(() => document.querySelector('[data-action="rocket"] svg').dataset.animated === 'true')
  assert.ok(await animations() > 0)
  await page.evaluate(() => window.preference({ enabled: false }))
  assert.equal(await animations(), 0)
  await assertStaticHeart()
  await page.evaluate(() => window.preference({ enabled: true }))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await animations(), 0)
  await assertStaticHeart()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('#disabled').hover({ force: true })
  assert.equal(await actionAnimations(), 0)
  assert.ok(await animations('#generating') > 0)
  await page.mouse.move(5, 5)
  await page.screenshot({ path: path.join(output, 'dark.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await page.screenshot({ path: path.join(output, 'light.png') })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ output, checks: 'status autoplay without hover, hover-only actions, static reset, done once, disabled controls, performance toggle, live progress, global switch, reduced motion, both themes' }))
} finally { await browser?.close(); await server.close() }
