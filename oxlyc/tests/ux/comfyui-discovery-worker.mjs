// Compiled production worker; all search roots and launcher hints are isolated fixtures.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { discoverRuntimesInBackground } = require('../../dist-electron/comfyui/runtimeDiscoveryBackground.js')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-comfy-scan-worker-'))
const drives = ['C', 'F'].map(name => path.join(root, name))
for (const drive of drives) for (const file of ['AI/ComfyUI portable/ComfyUI/main.py', 'AI/ComfyUI portable/ComfyUI/comfy/cli_args.py', 'AI/ComfyUI portable/python_embeded/python.exe']) {
  const target = path.join(drive, file); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, 'fixture, never executed')
}
let ticks = 0
const timer = setInterval(() => ticks++, 5)
try {
  const result = await discoverRuntimesInBackground(path.join(root, 'settings'), { home: path.join(root, 'home'), roots: drives, platformHints: false })
  assert.equal(result.installations.length, 2); assert.equal(result.driveCount, 2); assert(ticks > 0)
  assert(result.installations.every(item => item.directory.startsWith(root)))
  console.log(JSON.stringify({ installations: result.installations.map(item => item.directory), mainThreadTicksWhileScanning: ticks, scanned: result.scanned }))
} finally { clearInterval(timer) }
