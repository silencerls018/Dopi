// After build:electron, exercise the actual worker inside an isolated ASAR.
// No application window, user settings, API key or project is involved.
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')
const assert = require('node:assert/strict')

async function smoke() {
  const builder = createRequire(require.resolve('electron-builder'))
  const asar = createRequire(builder.resolve('app-builder-lib'))('@electron/asar')
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-workspace-'))
  const input = path.join(temp, 'app')
  const archive = path.join(temp, 'app.asar')
  try {
    fs.mkdirSync(input)
    for (const file of ['compute.js', 'computeWorker.js']) {
      fs.copyFileSync(path.resolve('dist-electron/capabilityCore/workspace', file), path.join(input, file))
    }
    const included = new Set()
    function include(pkg, from) {
      if (included.has(pkg)) return
      included.add(pkg)
      let root = path.dirname(from.resolve(pkg))
      while (!fs.existsSync(path.join(root, 'package.json'))) {
        assert.notEqual(root, path.dirname(root))
        root = path.dirname(root)
      }
      const manifest = path.join(root, 'package.json')
      const info = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      assert.equal(info.name, pkg)
      fs.cpSync(root, path.join(input, 'node_modules', pkg), { recursive: true })
      for (const child of Object.keys(info.dependencies || {})) include(child, createRequire(manifest))
    }
    for (const pkg of ['zod', 'quickjs-emscripten-core', '@jitl/quickjs-singlefile-cjs-release-sync']) include(pkg, require)
    await asar.createPackage(input, archive)
    const env = { ...process.env, DOPI_TEST_ARCHIVE: archive }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawnSync(require('electron'), ['--user-data-dir=' + path.join(temp, 'profile'), __filename],
      { cwd: temp, env, encoding: 'utf8', windowsHide: true, timeout: 30000 })
    if (child.error) throw child.error
    assert.equal(child.status, 0, child.stderr + child.stdout)
    assert.match(child.stdout, /PASS: isolated ASAR/)
    console.log(child.stdout.trim())
  } finally {
    if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('dopi-workspace-'))
      fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
  }
}

async function run() {
  const { app } = require('electron')
  try {
    await app.whenReady()
    const { runWorkspaceCode } = require(path.join(process.env.DOPI_TEST_ARCHIVE, 'compute.js'))
    const data = await runWorkspaceCode(
      'return { result:[typeof process, typeof require], files:{"out.csv":files["data.csv"].split(",").sort().join(",")} }',
      { 'data.csv': '4,2,1' }, new AbortController().signal)
    assert.deepEqual(data, { result: ['undefined','undefined'], files: { 'out.csv':'1,2,4' } })
    console.log('PASS: isolated ASAR worker, Electron ' + process.versions.electron)
    app.exit(0)
  } catch (error) { console.error(error); app.exit(1) }
}

if (process.versions.electron) void run()
else smoke().catch(error => { console.error(error); process.exitCode = 1 })
