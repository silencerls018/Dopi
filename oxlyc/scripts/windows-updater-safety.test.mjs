import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
const roots = []
const script = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../更新-Dopi.ps1')
const powershell = path.join(process.env.SystemRoot || 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe')
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })
function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (result.status !== 0) throw new Error(result.stderr)
  return result.stdout.trim()
}
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-update-中文 ')); roots.push(root)
  const remote = path.join(root, 'remote'), producer = path.join(root, 'producer'), consumer = path.join(root, 'consumer')
  git(root, 'init', '--bare', remote); git(root, 'clone', remote, producer)
  git(producer, 'config', 'user.email', 'test@example.invalid'); git(producer, 'config', 'user.name', 'Test')
  git(producer, 'checkout', '-b', 'V6')
  fs.writeFileSync(path.join(producer, 'tracked.txt'), 'initial')
  git(producer, 'add', 'tracked.txt'); git(producer, 'commit', '-m', 'initial'); git(producer, 'push', '-u', 'origin', 'V6')
  git(root, 'clone', '--branch', 'V6', remote, consumer)
  fs.copyFileSync(script, path.join(consumer, '更新-Dopi.ps1'))
  fs.writeFileSync(path.join(consumer, '启动-Dopi.ps1'), "Set-Content -LiteralPath (Join-Path $PSScriptRoot 'launcher-ran.txt') -Value ($args -join ',')\nexit 0\n")
  fs.writeFileSync(path.join(consumer, 'local-user-data.txt'), 'preserve user data')
  fs.writeFileSync(path.join(producer, 'tracked.txt'), 'remote update')
  git(producer, 'add', 'tracked.txt'); git(producer, 'commit', '-m', 'remote update'); git(producer, 'push')
  return { producer, consumer }
}
function update(consumer) {
  return spawnSync(powershell, ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(consumer, '更新-Dopi.ps1')], { cwd: consumer, encoding: 'utf8', windowsHide: true, timeout: 30_000 })
}
describe.skipIf(process.platform !== 'win32')('Windows updater preserves the chosen branch and local work', () => {
  it('fast-forwards V6 and launches without switching to main or deleting untracked data', () => {
    const { consumer } = fixture()
    const result = update(consumer)
    expect(result.status, result.stderr || result.stdout).toBe(0)
    expect(git(consumer, 'branch', '--show-current')).toBe('V6')
    expect(fs.readFileSync(path.join(consumer, 'tracked.txt'), 'utf8')).toBe('remote update')
    expect(fs.readFileSync(path.join(consumer, 'local-user-data.txt'), 'utf8')).toBe('preserve user data')
    expect(fs.existsSync(path.join(consumer, 'launcher-ran.txt'))).toBe(true)
    expect(fs.readFileSync(path.join(consumer, 'launcher-ran.txt'), 'utf8').trim()).toBe('')
  }, 40_000)
  it('keeps an overlapping local modification and does not launch after a refused update', () => {
    const { consumer } = fixture()
    const before = git(consumer, 'rev-parse', 'HEAD')
    fs.writeFileSync(path.join(consumer, 'tracked.txt'), 'local modification')
    const result = update(consumer)
    expect(result.status).not.toBe(0)
    expect(git(consumer, 'rev-parse', 'HEAD')).toBe(before)
    expect(fs.readFileSync(path.join(consumer, 'tracked.txt'), 'utf8')).toBe('local modification')
    expect(fs.existsSync(path.join(consumer, 'launcher-ran.txt'))).toBe(false)
  }, 40_000)
})
