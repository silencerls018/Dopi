// Real video and renderer components; no model requests or user project changes.
import { createServer } from 'vite'
import react from '@vitejs/plugin-react'
import { chromium } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const output = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-video-regeneration-'))
const videoPath = path.join(output, 'previous.mp4')
execFileSync(require('@ffmpeg-installer/ffmpeg').path, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=10', '-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-threads', '1', videoPath], { windowsHide: true })
const videoBytes = await fs.readFile(videoPath)
const server = await createServer({ root, configFile: false, appType: 'custom', plugins: [react()],
  optimizeDeps: { entries: [], include: ['react', 'react-dom/client', 'react-dom', 'react-i18next', 'i18next', '@mantine/core', '@mantine/modals', '@tabler/icons-react', 'clsx', 'tailwind-merge', 'zustand', 'zustand/middleware', 'zustand/middleware/immer', 'immer'] },
  server: { host: '127.0.0.1', port: 0 },
})
server.middlewares.use('/__previous-video.mp4', (_req, res) => {
  res.setHeader('Content-Type', 'video/mp4'); res.setHeader('Content-Length', videoBytes.length); res.end(videoBytes)
})
server.middlewares.use('/__video-regeneration', async (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  res.end(await server.transformIndexHtml('/__video-regeneration', `<!doctype html><html data-mantine-color-scheme="dark"><head><meta charset="utf-8"><link rel="stylesheet" href="/tailwind.generated.css"><style>body{margin:0;background:var(--oxlyc-paper)}#node{position:relative;width:640px;height:360px;margin:70px;overflow:hidden;border-radius:16px}</style></head><body><div id="root"></div><script type="module">
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import i18n from '/src/i18n/index.ts';
import {NodeVideoPlaybackGuard} from '/src/workbench/generationCanvas/nodes/NodeVideoPlaybackGuard.tsx';
import {GeneratingOverlay} from '/src/workbench/generationCanvas/nodes/render/CardCommon.tsx';
await i18n.changeLanguage('zh-CN');
function App(){const [phase,setPhase]=React.useState('success');window.setPhase=value=>flushSync(()=>setPhase(value));const generating=phase==='queued'||phase==='running';return React.createElement('div',{id:'node',className:'generation-canvas-v2-node'},
 React.createElement(NodeVideoPlaybackGuard,{nodeId:'test',rawUrl:location.origin+'/__previous-video.mp4',generating,priority:true,muted:true,playsInline:true,preload:'auto',className:'h-full w-full object-contain pointer-events-none'}),
 generating?React.createElement(GeneratingOverlay):null)}
createRoot(document.getElementById('root')).render(React.createElement(App));
</script></body></html>`))
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ headless: true, ...(process.platform === 'win32' ? { channel: 'msedge' } : {}) })
  const page = await browser.newPage({ viewport: { width: 800, height: 500 } })
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__video-regeneration`)
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2, { timeout: 60000 })
  const player = page.locator('[data-node-video-player]')
  const loader = page.locator('.oxlyc-loading-mark')
  await page.mouse.move(20, 20)
  assert.ok(await player.getByRole('button', { name: '播放', exact: true }).first().isVisible())

  // Hover playback reveals the original bug: leaving pauses and exposes the higher-z play button.
  await page.mouse.move(380, 230)
  await page.waitForFunction(() => !document.querySelector('video').paused)
  await page.evaluate(() => window.setPhase('queued'))
  await page.waitForFunction(() => document.querySelector('video').paused)
  for (const phase of ['queued', 'running']) {
    await page.evaluate(value => window.setPhase(value), phase)
    for (const [x, y] of [[20, 20], [380, 230], [20, 20]]) {
      await page.mouse.move(x, y)
      await page.waitForTimeout(180) // Exceed the real 120 ms hover-intent timer.
      assert.equal(await player.getByRole('button').count(), 0)
      assert.equal(await loader.isVisible(), true)
      assert.equal(await page.locator('video').evaluate(video => video.paused), true)
    }
  }
  await page.locator('#node').screenshot({ path: path.join(output, 'running-without-hover.png') })
  await page.mouse.move(380, 230)
  await page.locator('#node').screenshot({ path: path.join(output, 'running-with-hover.png') })

  // A late playback event must not restart the old result underneath the generation indicator.
  await page.locator('video').evaluate(video => video.play().catch(() => {}))
  await page.waitForFunction(() => document.querySelector('video').paused)

  // Completion or failure restores the original playback affordance and hover behavior.
  for (const phase of ['success', 'error']) {
    await page.mouse.move(20, 20)
    await page.evaluate(value => window.setPhase(value), phase)
    assert.equal(await loader.count(), 0)
    assert.ok(await player.getByRole('button', { name: '播放', exact: true }).first().isVisible())
    await page.mouse.move(380, 230)
    await page.waitForFunction(() => !document.querySelector('video').paused)
    await page.mouse.move(20, 20)
    await page.waitForFunction(() => document.querySelector('video').paused)
  }

  // Generation can start inside the hover-intent window, before playback has begun.
  await player.evaluate(element => element.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })))
  await page.evaluate(() => window.setPhase('queued'))
  await page.waitForTimeout(180)
  assert.equal(await page.locator('video').evaluate(video => video.paused), true)
  assert.equal(await player.getByRole('button').count(), 0)
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ output, checks: 'Queued/running, hover enter/leave, late play, pending hover timer, success/error recovery passed.' }))
} finally {
  await browser?.close()
  await server.close()
}
