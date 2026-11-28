import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-generate-icons-'))
const server = await createServer({ root, configFile: false, appType: 'custom', plugins: [react()],
  optimizeDeps: { entries: [], include: ['react', 'react-dom/client', 'react-dom', 'react-i18next', 'i18next', '@mantine/core', '@mantine/modals', '@tabler/icons-react', 'clsx', 'tailwind-merge', 'zustand', 'zustand/middleware', 'zustand/middleware/immer', 'immer'] },
  server: { host: '127.0.0.1', port: 0 },
})
server.middlewares.use('/__generate-icons', async (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(await server.transformIndexHtml('/__generate-icons', `<!doctype html><html data-mantine-color-scheme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/tailwind.generated.css"><style>body{margin:0;background:var(--oxlyc-paper);color:var(--oxlyc-ink);font-family:var(--oxlyc-font-sans)}main{padding:48px}h1{font-size:22px;margin-bottom:12px}p{font-size:13px;opacity:.6}.row{display:flex;gap:40px;margin:28px 0;align-items:center}.sample{display:flex;align-items:center;gap:12px}.large{display:grid;place-items:center;width:150px;height:150px;border-radius:50%;background:var(--oxlyc-ink);color:var(--oxlyc-paper);border:0}</style></head><body><div id="root"></div><script type="module">
import React from 'react';import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
import {GenerateActionIcon} from '/src/ui/animation/GenerateActionIcon.tsx';
import {SemanticDotIcon} from '/src/ui/animation/SemanticDotIcon.tsx';
import {GENERATE_BUTTON_CLASS} from '/src/workbench/generationCanvas/nodes/nodeComposerStyles.ts';
import {setCanvasPerformanceMode} from '/src/media/canvasPerformanceStore.ts';
import {setWorkDotPreference} from '/src/ui/animation/workDotMatrixPreference.ts';
const el=React.createElement;window.clicks=0;window.performanceMode=v=>flushSync(()=>setCanvasPerformanceMode(v));window.preference=v=>flushSync(()=>setWorkDotPreference(v));
function App(){const [disabled,setDisabled]=React.useState(false);const [loading,setLoading]=React.useState(false);window.disable=v=>flushSync(()=>setDisabled(v));window.loading=v=>flushSync(()=>setLoading(v));return el('main',{},el('h1',{},'生成按钮 · 默认循环，悬停变色'),el('p',{},'图片使用小火箭，视频使用 Twin Peaks 点阵折线。性能模式下全部静止。'),
 el('div',{className:'row'},['image','video'].map(media=>el('div',{key:media,className:'sample'},el('button',{id:media,className:GENERATE_BUTTON_CLASS+' generate-action-button',disabled,onClick:()=>window.clicks++,title:media},loading?el(SemanticDotIcon,{kind:'loading'}):el(GenerateActionIcon,{media,enabled:!disabled})),el('span',{},media==='image'?'图片生成':'视频生成')))),
 el('div',{className:'row'},['image','video'].map(media=>el('button',{key:media,className:'large generate-action-button',disabled,'data-large':media},el(GenerateActionIcon,{media,size:110,enabled:!disabled})))))}
createRoot(document.getElementById('root')).render(el(App));
</script></body></html>`))
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'msedge' } : {}) })
  const page = await browser.newPage({ viewport: { width: 700, height: 480 }, deviceScaleFactor: 2 })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__generate-icons`)
  await page.locator('#video svg').waitFor({ timeout: 60000 })
  const animations = () => page.evaluate(() => document.getAnimations().filter(a => a.effect?.target?.closest('.generate-action-icon')).length)
  await page.mouse.move(5, 5)
  assert.equal(await page.locator('.generate-action-icon[data-animated="true"]').count(), 4)
  assert.equal(await animations(), 6) // Two rocket animations and one chevron transform per size.
  for (const media of ['image', 'video']) {
    const button = page.locator('#' + media)
    const svg = button.locator('svg')
    const color = await svg.evaluate(el => getComputedStyle(el).color)
    const bounds = await button.boundingBox()
    assert.equal(bounds.width, 30)
    assert.equal(bounds.height, 30)
    assert.equal(await svg.getAttribute('data-media'), media)
    await button.hover()
    await page.waitForFunction(id => document.querySelector('#' + id + ' svg').dataset.hovered === 'true', media)
    assert.notEqual(await svg.evaluate(el => getComputedStyle(el).color), color)
    const moving = svg.locator(media === 'image' ? '.generate-action-icon__rocket' : '.generate-action-icon__chevron')
    assert.equal(await moving.evaluate(el => getComputedStyle(el).animationDuration), '1.2s')
    await page.mouse.move(5, 5)
    await page.waitForFunction(id => document.querySelector('#' + id + ' svg').dataset.hovered === 'false', media)
    assert.equal(await moving.evaluate(el => getComputedStyle(el).animationDuration), '2.4s')
    assert.equal(await svg.evaluate(el => getComputedStyle(el).color), color)
  }
  assert.equal(await page.evaluate(() => window.clicks), 0)
  await page.locator('#image').click()
  assert.equal(await page.evaluate(() => window.clicks), 1)
  await page.evaluate(() => window.performanceMode(true))
  assert.equal(await animations(), 0)
  await page.locator('#video').hover()
  assert.equal(await animations(), 0)
  await page.evaluate(() => window.performanceMode(false))
  assert.equal(await animations(), 6)
  await page.evaluate(() => window.disable(true))
  assert.equal(await animations(), 0)
  await page.evaluate(() => window.disable(false))
  assert.equal(await animations(), 6)
  await page.evaluate(() => window.preference({ enabled: false }))
  assert.equal(await animations(), 0)
  await page.evaluate(() => window.preference({ enabled: true }))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  assert.equal(await animations(), 0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => window.loading(true))
  assert.equal(await page.locator('#image [data-expression="heart"]').count(), 1)
  assert.equal(await page.locator('#video [data-expression="heart"]').count(), 1)
  await page.evaluate(() => window.loading(false))
  assert.equal(await page.locator('#image svg').getAttribute('data-media'), 'image')
  assert.equal(await page.locator('#video svg').getAttribute('data-media'), 'video')
  await page.mouse.move(5, 5)
  await page.screenshot({ path: path.join(output, 'idle.png') })
  await page.locator('[data-large="image"]').hover()
  await page.screenshot({ path: path.join(output, 'hover-image.png') })
  await page.locator('[data-large="video"]').hover()
  await page.screenshot({ path: path.join(output, 'hover-video.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await page.screenshot({ path: path.join(output, 'light.png') })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ output, checks: 'Fixed image/video mapping, idle loops, hover color and motion, 30px geometry, click only, disabled/performance/global/reduced-motion stops, original heart during generation, both themes' }))
} finally { await browser?.close(); await server.close() }
