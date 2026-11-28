import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import http from 'node:http'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const root = process.cwd(), output = path.join(root, '.artifacts/node-reference-dock-preview')
fs.mkdirSync(output, { recursive: true })
await build({ entryPoints: ['tests/ux/node-reference-dock.fixture.tsx'], outfile: path.join(output, 'bundle.js'), bundle: true, format: 'esm', minify: true,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false }) }, loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' } })
if (!process.argv.includes('--build-only')) http.createServer((req, res) => {
  const url = req.url.split('?')[0]
  const files = { '/bundle.js': [path.join(output, 'bundle.js'), 'text/javascript'], '/bundle.css': [path.join(output, 'bundle.css'), 'text/css'], '/style.css': [path.join(root, 'public/tailwind.generated.css'), 'text/css'] }
  if (/^\/tests\/ux\/fixtures\/reference-[ab]\.png$/.test(url)) files[url] = [path.join(root, url.slice(1)), 'image/png']
  if (files[url]) { res.writeHead(200, { 'content-type': files[url][1] }); res.end(fs.readFileSync(files[url][0])); return }
  if (url !== '/') { res.writeHead(404); res.end(); return }
  res.setHeader('content-type', 'text/html; charset=utf-8')
  res.end('<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><title>节点输入框 · 排版试版</title><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/bundle.css"></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')
}).listen(5188, '127.0.0.1', () => console.log('Preview ready: http://127.0.0.1:5188'))
