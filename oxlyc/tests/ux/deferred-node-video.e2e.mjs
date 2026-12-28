import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const clip = execFileSync(require('@ffmpeg-installer/ffmpeg').path, [
  '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=64x48:rate=10', '-t', '1',
  '-an', '-c:v', 'libvpx', '-pix_fmt', 'yuv420p', '-threads', '1', '-f', 'webm', 'pipe:1',
], { windowsHide: true })

// Exercise actual StrictMode ref replay, which is absent from production builds.
const bundle = await build({
  stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
    import React from 'react'
    import { createRoot } from 'react-dom/client'
    import { DeferredNodeVideo } from './src/workbench/generationCanvas/nodes/DeferredNodeMedia'
    const root = createRoot(document.getElementById('root'))
    window.videoRef = React.createRef()
    window.renderVideo = ref => root.render(<React.StrictMode>
      <DeferredNodeVideo src="/clip.webm" muted preload="metadata" ref={ref} />
    </React.StrictMode>)
    window.unmount = () => root.unmount()
    window.renderVideo(window.videoRef)
  ` },
  bundle: true, write: false, outdir: '.tmp/deferred-node-video', jsx: 'automatic', format: 'esm',
  define: { 'process.env.NODE_ENV': '"development"', 'import.meta.env': '{ "DEV":true }' },
  loader: { '.svg': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl' },
})

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true })
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.pathname === '/clip.webm') return route.fulfill({ contentType: 'video/webm', body: clip })
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' })
    return route.abort()
  })
  await page.goto('http://fixture.invalid/')
  page.setDefaultTimeout(10000)
  await page.addScriptTag({ type: 'module', content: bundle.outputFiles.find(file => file.path.endsWith('.js')).text })
  await page.waitForFunction(() => window.videoRef?.current)
  const video = await page.locator('video').elementHandle()
  assert.equal(await video.getAttribute('src'), '/clip.webm')
  await page.waitForFunction(() => window.videoRef.current.readyState >= 2)
  await page.evaluate(() => window.renderVideo(node => {
    window.secondRef = node
    return () => { window.secondRef = 'cleaned' }
  }))
  await page.waitForFunction(() => window.secondRef === document.querySelector('video'))
  assert.equal(await page.evaluate(() => window.videoRef.current), null)
  assert.ok(await video.evaluate(node => node === window.secondRef && node.readyState >= 2))
  assert.equal(await video.getAttribute('src'), '/clip.webm')
  await page.evaluate(() => window.unmount())
  assert.equal(await page.evaluate(() => window.secondRef), 'cleaned')
  assert.equal(await video.getAttribute('src'), null)
  assert.deepEqual(errors, [])
  console.log('Deferred video first frame, ref replacement and unmount passed')
} finally {
  await browser.close()
}
