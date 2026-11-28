// Real clean installation; downloads pinned artifacts and uses no MiniMax/Python installation.
// Run after build:electron. Does not download models or invoke a paid model.
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { ComfyRuntimeManager } = require('../../dist-electron/comfyui/runtimeManager.js')
const root = process.env.COMFYUI_INSTALL_TEST_ROOT || path.resolve('..', '.tmp', 'comfy-fresh-' + Date.now().toString(36))
const settings = root + '-settings'
const output = path.resolve('.artifacts/comfyui-install')
fs.mkdirSync(output, { recursive: true })
const target = process.env.COMFYUI_INSTALL_TEST_TARGET || 'cuda12'
const fresh = !fs.existsSync(root)
// Remove host Python/venv/Hub discovery from subprocess PATH. System DLLs/drivers remain the OS prerequisite.
process.env.PATH = [path.join(process.env.SystemRoot, 'System32'), process.env.SystemRoot].join(path.delimiter)
process.env.PYTHONPATH = 'Z:\\must-not-be-used'
process.env.PYTHONHOME = 'Z:\\must-not-be-used'
const manager = new ComfyRuntimeManager(settings, root)
const existing = await manager.inspect(undefined, [], false)
assert.equal(existing.installed, null)
assert.equal(existing.services.length, 0)
const minimax = 'http://127.0.0.1:18188'
const miniSettingsBefore = await fetch(minimax + '/settings').then(r => r.json()).catch(() => null)
const initial = manager.install(root, target)
fs.writeFileSync(path.join(output, 'running.json'), JSON.stringify({ root, settings, target, fresh, initial }, null, 2))
let previous = ''
const timer = setInterval(() => {
  const state = manager.state()
  fs.writeFileSync(path.join(output, 'progress.json'), JSON.stringify(state, null, 2))
  const progress = state.total ? Math.floor((state.received || 0) / state.total * 100 / 10) * 10 : ''
  const message = state.phase + ':' + progress
  if (message !== previous) { console.log(state.message, progress === '' ? '' : progress + '%'); previous = message }
}, 1000)
try {
  const state = await manager.settled()
  assert.equal(state.phase, 'ready', JSON.stringify(state))
  const base = state.baseUrl
  const stats = await fetch(base + '/system_stats').then(r => r.json())
  assert(stats.system.argv.some(arg => arg.includes(root)), 'Backend launched from isolated root')
  assert(!stats.system.argv.some(arg => /\.hub|\.hub-c/.test(arg)), 'No MiniMax interpreter or source')
  const submit = await fetch(base + '/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    prompt: { '1': { class_type: 'EmptyImage', inputs: { width: 64, height: 64, batch_size: 2, color: 255 } },
      '2': { class_type: 'SaveImage', inputs: { images: ['1', 0], filename_prefix: 'oxlyc-install-acceptance' } } },
  }) }).then(r => r.json())
  assert(submit.prompt_id, JSON.stringify(submit))
  let history
  for (let i = 0; i < 100; i++) {
    history = (await fetch(base + '/history/' + submit.prompt_id).then(r => r.json()))[submit.prompt_id]
    if (history) break
    await new Promise(resolve => setTimeout(resolve, 500))
  }
  assert.equal(history?.status?.status_str, 'success', JSON.stringify(history))
  assert.equal(history.outputs['2'].images.length, 2)
  for (const image of history.outputs['2'].images) assert(fs.existsSync(path.join(root, 'data', 'output', image.subfolder, image.filename)))
  const resumed = new ComfyRuntimeManager(settings, root)
  assert(resumed.installed())
  resumed.start()
  assert.equal((await resumed.settled()).baseUrl, base, 'Restarted app reuses managed service')
  if (miniSettingsBefore) assert.deepEqual(await fetch(minimax + '/settings').then(r => r.json()), miniSettingsBefore)
  const report = { fresh, root, settings, base, target, backend: stats.system.comfyui_version, python: stats.system.python_version,
    miniMaxSettingsCompared: Boolean(miniSettingsBefore),
    checks: ['No settings or existing service discovery', 'Full pinned downloads and SHA-256 checks', 'Independent Python; no host PATH dependency', 'Offline wheels installation', 'Core endpoints ready', 'Two real model-free outputs', 'New manager restores installation', ...(miniSettingsBefore ? ['MiniMax settings preserved'] : [])] }
  fs.writeFileSync(path.join(output, 'acceptance.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
} finally { clearInterval(timer) }
