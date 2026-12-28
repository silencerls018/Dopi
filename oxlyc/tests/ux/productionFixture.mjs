import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'
import { once } from 'node:events'
import { randomInt } from 'node:crypto'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'

/** Shared isolated production browser harness; never opens user projects/sessions. */
export async function withProductionFixture(entry, artifactName, run, options = {}) {
  const require = createRequire(import.meta.url)
  const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
  const root = process.cwd()
  const output = path.join(root, '.artifacts', artifactName)
  fs.mkdirSync(output, { recursive: true })
  const staticRoot = options.vite ? path.join(output, 'vite') : output
  if (options.vite) {
    // V8's production Worker URLs require Vite's real worker transform.
    const { build: viteBuild } = await import('vite')
    await viteBuild({ configFile: false, root, publicDir: false, logLevel: 'error',
      define: { 'process.env.NODE_ENV': '"production"' }, esbuild: { jsx: 'automatic' }, worker: { format: 'es' },
      build: { outDir: staticRoot, emptyOutDir: true, target: 'es2022', minify: 'esbuild',
        lib: { entry: path.join(root, entry), formats: ['es'], fileName: () => 'bundle.js', cssFileName: 'bundle' } } })
  } else await build({ entryPoints: [path.join(root, entry)], outfile: path.join(output, 'bundle.js'), bundle: true, format: 'esm', minify: true,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false }) }, loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl', '.ico': 'dataurl' } })
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1cAAAAASUVORK5CYII=', 'base64')
  const server = http.createServer((req, res) => {
    if (req.url === '/oxlyc-logo.svg') { res.writeHead(200, { 'content-type': 'image/svg+xml' }); res.end(fs.readFileSync(path.join(root, 'public/oxlyc-logo.svg'))); return }
    if (req.url.startsWith('/assets/vendor-logos/')) {
      const asset = path.resolve(root, 'src', '.' + req.url.split('?')[0])
      if (asset.startsWith(path.join(root, 'src/assets/vendor-logos') + path.sep) && fs.existsSync(asset)) {
        res.writeHead(200, { 'content-type': asset.endsWith('.svg') ? 'image/svg+xml' : 'image/png' }); res.end(fs.readFileSync(asset)); return
      }
    }
    if (req.url.startsWith('/canvas-scenes/') || req.url.startsWith('/vendors/') || req.url.startsWith('/brand/')) {
      const asset = path.resolve(root, 'public', '.' + req.url.split('?')[0])
      if (asset.startsWith(path.join(root, 'public') + path.sep) && fs.existsSync(asset)) {
        const mime = asset.endsWith('.bin') ? 'application/octet-stream'
          : asset.endsWith('.svg') ? 'image/svg+xml' : asset.endsWith('.webp') ? 'image/webp' : 'image/png'
        res.writeHead(200, { 'content-type': mime }); res.end(fs.readFileSync(asset)); return
      }
    }
    if (req.url.startsWith('/image/') || req.url.startsWith('/thumbnail/')) { res.writeHead(200, { 'content-type': 'image/png' }); res.end(png); return }
    if (req.url === '/bundle.js') { res.writeHead(200, { 'content-type': 'text/javascript' }); res.end(fs.readFileSync(path.join(staticRoot, 'bundle.js'))); return }
    if (req.url === '/bundle.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(fs.existsSync(path.join(staticRoot, 'bundle.css')) ? fs.readFileSync(path.join(staticRoot, 'bundle.css')) : ''); return }
    if (options.vite && /\.(?:m?js|wasm|css)(?:\?|$)/.test(req.url)) {
      const asset = path.resolve(staticRoot, '.' + req.url.split('?')[0])
      if (asset.startsWith(staticRoot + path.sep) && fs.existsSync(asset) && fs.statSync(asset).isFile()) {
        res.writeHead(200, { 'content-type': /\.m?js$/.test(asset) ? 'text/javascript' : asset.endsWith('.wasm') ? 'application/wasm' : 'text/css' })
        res.end(fs.readFileSync(asset)); return
      }
    }
    if (req.url === '/style.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(fs.readFileSync(path.join(root, 'public/tailwind.generated.css'))); return }
    res.end('<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/bundle.css"></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')
  })
  // Windows can choose a browser-blocked port (e.g. 6000) for listen(0).
  for (let attempt = 0; ; attempt++) {
    const ready = once(server, 'listening')
    server.listen(randomInt(20_000, 60_000), '127.0.0.1')
    try { await ready; break }
    catch (error) { if (error.code !== 'EADDRINUSE' || attempt >= 15) throw error }
  }
  const base = `http://127.0.0.1:${server.address().port}`
  let browser
  try {
    browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome', headless: true })
    const page = await browser.newPage({ viewport: { width: 1100, height: 800 }, deviceScaleFactor: options.deviceScaleFactor ?? 1 })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    try { await run(page, { base, output }) }
    catch (error) { if (errors.length) console.error('Fixture page errors:', errors); throw error }
    assert.deepEqual(errors, [])
  } finally { if (browser) await browser.close(); server.close() }
}
