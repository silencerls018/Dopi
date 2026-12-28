import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'

/** Same real-canvas acceptance in the installed Electron engine, isolated from user projects.
 * Foreground visibility/focus are emulated because the acceptance window stays offscreen. */
export async function withFoliageDesktopFixture(entry, name, run) {
  const require = createRequire(import.meta.url), root = process.cwd()
  const output = path.join(root, '.artifacts', `${name}-electron`)
  const session = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-foliage-electron-'))
  fs.mkdirSync(output, { recursive: true })
  const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
  await build({ entryPoints: [path.join(root, entry)], outfile: path.join(output, 'bundle.js'), bundle: true, format: 'esm', minify: true,
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false }) },
    loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.png': 'dataurl', '.webp': 'dataurl', '.svg': 'dataurl', '.ico': 'dataurl' } })
  const assets = new Map([
    ['/canvas-scenes/light/galaxy.webp', [path.join(root, 'public/canvas-scenes/light/galaxy.webp'), 'image/webp']],
    ...['neon-harbor', 'daybreak', 'vesper', 'nebula', 'nebula-volume'].map(name => [`/canvas-scenes/${name}.webp`, [path.join(root, 'public/canvas-scenes', name + '.webp'), 'image/webp']]),
    ['/canvas-scenes/vesper.glb', [path.join(root, 'public/canvas-scenes/vesper.glb'), 'model/gltf-binary']],
    ['/canvas-scenes/nebula-flight.bin', [path.join(root, 'public/canvas-scenes/nebula-flight.bin'), 'application/octet-stream']],
    ['/bundle.js', [path.join(output, 'bundle.js'), 'text/javascript']], ['/bundle.css', [path.join(output, 'bundle.css'), 'text/css']],
    ['/style.css', [path.join(root, 'public/tailwind.generated.css'), 'text/css']], ['/oxlyc-logo.svg', [path.join(root, 'public/oxlyc-logo.svg'), 'image/svg+xml']],
  ])
  const server = http.createServer((req, res) => {
    const asset = assets.get(req.url.split('?')[0])
    if (asset) { res.writeHead(200, { 'content-type': asset[1] }); res.end(fs.readFileSync(asset[0])); return }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end('<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/bundle.css"></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  const main = path.join(session, 'main.cjs')
  fs.writeFileSync(main, `const {app,BrowserWindow}=require('electron');
app.setPath('userData',${JSON.stringify(path.join(session, 'user-data'))});
app.whenReady().then(()=>{const window=new BrowserWindow({show:false,width:1440,height:960,webPreferences:{offscreen:true,backgroundThrottling:false}});window.loadURL('about:blank')});`)
  let app
  try {
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
    app = await electron.launch({ executablePath: require('electron'), args: [main], cwd: root, env })
    const page = await app.firstWindow(), errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false })
      document.hasFocus = () => true
    })
    await run(page, { base, output })
    assert.deepEqual(errors, [])
    console.log('PASS isolated Electron engine; foreground state emulated in an offscreen window')
  } finally {
    if (app) await app.close()
    server.close()
  }
}
