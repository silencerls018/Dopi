import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const bundleRoot = path.resolve(appRoot, '..')
const runScript = path.join(bundleRoot, 'run-oxlyc.ps1')
const setupScript = path.join(bundleRoot, '启动-Dopi.ps1')
const runCmd = path.join(bundleRoot, '启动-Dopi.cmd')
const windowsRoot = process.env.SystemRoot || 'C:\\Windows'
const powershell = path.join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
const minimalPath = [
  path.join(windowsRoot, 'System32'),
  windowsRoot,
  path.join(windowsRoot, 'System32', 'Wbem'),
  path.join(windowsRoot, 'System32', 'WindowsPowerShell', 'v1.0'),
].join(';')

function diagnosticEnv(nodeOverride) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    // Windows PowerShell must resolve its own Archive module, even when Node runs inside PowerShell 7.
    if (['path', 'psmodulepath', 'oxlyc_node_exe'].includes(key.toLowerCase())) delete env[key]
  }
  env.Path = minimalPath
  if (nodeOverride) env.OXLYC_NODE_EXE = nodeOverride
  return env
}

// Exercise the real launchers and resolver against an isolated deployment.
// Their Node diagnostics must not depend on this checkout's build timestamps
// or load the user's runtime settings / write the real setup log.
function diagnose(scriptPath, nodeOverride, fresh = true) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-launcher-'))
  try {
    for (const file of ['run-oxlyc.ps1', '启动-Dopi.ps1', 'resolve-oxlyc-node.ps1', 'prepare-dev-tools.ps1']) fs.copyFileSync(path.join(bundleRoot, file), path.join(root, file))
    const scripts = path.join(root, 'oxlyc', 'scripts')
    fs.mkdirSync(scripts, { recursive: true })
    fs.writeFileSync(path.join(scripts, 'ensure-build-fresh.mjs'), 'console.log(JSON.stringify(' + JSON.stringify({ fresh, reason: 'isolated-fixture' }) + '))')
    for (const file of ['bootstrap.mjs', 'start-electron.mjs']) fs.writeFileSync(path.join(scripts, file), 'throw new Error("diagnostics must not start an app or install runtime")')
    const bundledNode = path.join(root, '.runtime', 'node', 'node.exe')
    fs.mkdirSync(path.dirname(bundledNode), { recursive: true })
    try { fs.linkSync(process.execPath, bundledNode) } catch { fs.copyFileSync(process.execPath, bundledNode) }
    // The public CMD entry uses chcp 65001. Match its output encoding when
    // spawning PowerShell directly, including Node paths containing Chinese.
    const script = path.join(root, path.basename(scriptPath)).replaceAll("'", "''")
    const command = `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & '${script}' --diagnose`
    return { ...spawnSync(powershell,
      ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { cwd: root, env: diagnosticEnv(nodeOverride), encoding: 'utf8', timeout: 20_000, windowsHide: true }), bundledNode }
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}

describe.skipIf(process.platform !== 'win32')('Windows launcher Node fallback', () => {
  it('records a terminated desktop process even when it could not write its own log', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi exit log '))
    try {
      const scripts = path.join(root, 'oxlyc', 'scripts')
      fs.mkdirSync(scripts, { recursive: true })
      for (const name of ['启动-Dopi.ps1', 'resolve-oxlyc-node.ps1', 'prepare-dev-tools.ps1']) {
        fs.copyFileSync(path.join(bundleRoot, name), path.join(root, name))
      }
      fs.writeFileSync(path.join(scripts, 'hermes-runtime-setup.mjs'), 'console.log(JSON.stringify({ready:true}))')
      fs.writeFileSync(path.join(scripts, 'check-development-deps.mjs'), 'process.exit(0)')
      fs.writeFileSync(path.join(root, 'run-oxlyc.ps1'), 'exit -805306369')
      const result = spawnSync(powershell, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, '启动-Dopi.ps1')], {
        cwd: root, env: diagnosticEnv(process.execPath), encoding: 'utf8', windowsHide: true, timeout: 20_000,
      })
      expect(result.status, result.stderr || result.stdout).toBe(-805306369 >>> 0)
      expect(fs.readFileSync(path.join(root, '.runtime', 'oxlyc-setup.log'), 'utf8')).toContain('Dopi runner exited with code -805306369')
    } finally { fs.rmSync(root, { force: true, recursive: true }) }
  }, 25_000)

  it.each([
    [0, ''],
    [15, '请查看上方提示'],
    [-805306369, '无响应后已终止'],
  ])('reports and preserves exit code %i through the CMD entry point', (code, message) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi launcher '))
    const cmd = path.basename(runCmd)
    const stub = path.join(root, path.basename(setupScript))
    try {
      fs.copyFileSync(runCmd, path.join(root, cmd))
      fs.writeFileSync(stub, `exit ${code}\n`)
      const result = spawnSync(path.join(windowsRoot, 'System32', 'cmd.exe'), ['/d', '/c', cmd], {
        cwd: root, env: diagnosticEnv(), encoding: 'utf8', input: 'x\r\n', windowsHide: true, timeout: 10_000,
      })
      expect(result.error).toBeUndefined()
      expect(result.status, result.stderr).toBe(code >>> 0) // Windows returns an unsigned DWORD to Node.
      if (code === 0) expect(result.stdout.trim()).toBe('')
      else {
        expect(result.stdout).toContain(message)
        expect(result.stdout).toContain(String(code))
      }
    } finally {
      fs.rmSync(stub, { force: true })
      fs.rmSync(path.join(root, cmd), { force: true })
      fs.rmdirSync(root)
    }
  }, 15_000)

  it('extracts a local Node ZIP from a directory with spaces without downloading', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi local tools '))
    try {
      for (const file of ['resolve-oxlyc-node.ps1', 'prepare-dev-tools.ps1']) fs.copyFileSync(path.join(bundleRoot, file), path.join(root, file))
      const archiveRoot = `node-v${process.versions.node}-win-x64`
      const source = path.join(root, archiveRoot)
      fs.mkdirSync(source)
      // Compress-Archive needs an independent file. A hard link shares the running Node executable's lock.
      fs.copyFileSync(process.execPath, path.join(source, 'node.exe'))
      const script = `
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'resolve-oxlyc-node.ps1')
. (Join-Path $PSScriptRoot 'prepare-dev-tools.ps1')
$env:OXLYC_DEPENDENCY_DIR = Join-Path $PSScriptRoot 'dependencies'
New-Item -ItemType Directory -Path $env:OXLYC_DEPENDENCY_DIR | Out-Null
Compress-Archive -LiteralPath (Join-Path $PSScriptRoot '${archiveRoot}') -DestinationPath (Join-Path $env:OXLYC_DEPENDENCY_DIR '${archiveRoot}.zip') -CompressionLevel Fastest
$runtime = Join-Path $PSScriptRoot '.runtime'
if (-not (Install-DopiLocalNode -RuntimeRoot $runtime)) { throw 'local installation failed' }
$resolved = Resolve-OxlycNodeExecutable -RuntimeRoot $runtime
if (-not $resolved.Path.StartsWith($runtime)) { throw 'wrong Node selected' }
Write-Host 'LOCAL_NODE_OK'
`
      fs.writeFileSync(path.join(root, 'test.ps1'), '\ufeff' + script)
      const result = spawnSync(powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(root, 'test.ps1')], { env: diagnosticEnv(), encoding: 'utf8', windowsHide: true, timeout: 60_000 })
      expect(result.status, result.stderr || result.stdout).toBe(0)
      expect(result.stdout).toContain('LOCAL_NODE_OK')
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  }, 65_000)

  it('uses an explicit Node path even when the user PATH has no Node', () => {
    const result = diagnose(runScript, process.execPath)
    expect(result.status, result.stderr || result.stdout).toBe(0)
    expect(result.stdout).toContain(process.execPath)
    expect(result.stdout).toContain('fresh=True')
  }, 25_000)

  it(
    'discovers the bundled runtime with a stripped PATH',
    () => {
      for (const script of [runScript, setupScript]) {
        const result = diagnose(script)
        expect(result.status, result.stderr || result.stdout).toBe(0)
        expect(result.stdout).toMatch(/Node\.js \d+\.\d+\.\d+/)
        expect(result.stdout).toContain(result.bundledNode)
        expect(result.stdout).toContain('fresh=True')
      }
    },
    50_000,
  )

  it('reports a stale build without starting or rebuilding it during diagnostics', () => {
    const result = diagnose(runScript, process.execPath, false)
    expect(result.status, result.stderr || result.stdout).toBe(0)
    expect(result.stdout).toContain('fresh=False')
    expect(result.stdout).toContain('reason=isolated-fixture')
  }, 25_000)

  it('keeps both launchers on the resolved absolute Node and forwards diagnostic arguments', () => {
    expect(fs.readdirSync(bundleRoot)).toEqual(expect.arrayContaining(['启动-Dopi.cmd', '启动-Dopi.ps1', '更新-Dopi.ps1']))
    const runSource = fs.readFileSync(runScript, 'utf8')
    const setupSource = fs.readFileSync(setupScript, 'utf8')
    const cmdSource = fs.readFileSync(runCmd, 'utf8')
    expect(runSource).not.toMatch(/&\s+node(?:\.exe)?\b/i)
    expect(setupSource).not.toMatch(/&\s+node(?:\.exe)?\b/i)
    expect(runSource).toContain("& $nodeExecutable 'scripts\\start-electron.mjs'")
    expect(setupSource).toContain('& $nodeExecutable $bootstrap')
    expect(cmdSource).toContain('启动-Dopi.ps1" %*')
  })
})
