import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ensurePnpmRunner, REQUIRED_PNPM_VERSION, runPnpm } from './pnpmRunner.mjs'

function result(status, stdout = '', stderr = '') {
  return { status, stdout, stderr }
}

describe('pnpm runner', () => {
  it('accepts only the exact healthy system pnpm version', () => {
    const spawn = vi.fn((command, args) => {
      if (command === 'pnpm' && args.at(-1) === '--version') {
        return result(0, `${REQUIRED_PNPM_VERSION}\n`)
      }
      return result(1)
    })

    const runner = ensurePnpmRunner({
      runtimeRoot: 'C:\\runtime',
      nodeExecutable: 'C:\\node\\node.exe',
      env: {},
      platform: 'win32',
      fileSystem: { existsSync: () => false, mkdirSync: vi.fn() },
      spawn,
    })

    expect(runner.source).toBe('system-pnpm')
    expect(runner.version).toBe(REQUIRED_PNPM_VERSION)
  })

  it('ignores a broken Corepack shim and installs pinned pnpm with bundled npm', () => {
    const runtimeRoot = path.resolve('C:\\runtime')
    const nodeExecutable = path.resolve('C:\\node\\node.exe')
    const npmCli = path.join(path.dirname(nodeExecutable), 'node_modules', 'npm', 'bin', 'npm-cli.js')
    const cachedCli = path.join(runtimeRoot, 'package-manager', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
    const existing = new Set([npmCli])
    const spawn = vi.fn((command, args) => {
      if (command === 'pnpm' || command === 'corepack') return result(1, '', 'broken shim')
      if (command === nodeExecutable && args[0] === npmCli && args.at(-1) === '--version') {
        return result(0, '10.9.0\n')
      }
      if (command === nodeExecutable && args[0] === npmCli && args.includes('install')) {
        existing.add(cachedCli)
        return result(0)
      }
      if (command === nodeExecutable && args[0] === cachedCli) {
        return result(0, `${REQUIRED_PNPM_VERSION}\n`)
      }
      return result(1)
    })

    const onInstall = vi.fn()
    const runner = ensurePnpmRunner({
      runtimeRoot,
      nodeExecutable,
      env: {},
      platform: 'win32',
      fileSystem: {
        existsSync: (candidate) => existing.has(candidate),
        mkdirSync: vi.fn(),
      },
      spawn,
      onInstall,
    })

    expect(runner.source).toBe('npm-installed-pnpm')
    expect(runner.argsPrefix).toEqual([cachedCli])
    expect(onInstall).toHaveBeenCalledWith(REQUIRED_PNPM_VERSION)
    expect(spawn).toHaveBeenCalledWith(
      nodeExecutable,
      expect.arrayContaining([npmCli, 'install', `pnpm@${REQUIRED_PNPM_VERSION}`]),
      expect.objectContaining({ shell: false }),
    )
  })

  it('fails closed when no verified package manager or npm installer exists', () => {
    expect(() =>
      ensurePnpmRunner({
        runtimeRoot: 'C:\\runtime',
        nodeExecutable: 'C:\\node-only\\node.exe',
        env: {},
        platform: 'win32',
        fileSystem: { existsSync: () => false, mkdirSync: vi.fn() },
        spawn: () => result(1),
      }),
    ).toThrow(/完整的 Node\.js 20\.19\+/)
  })

  it('runs a resolved CLI through its verified Node executable', () => {
    const spawn = vi.fn(() => result(0))
    const runner = {
      command: 'C:\\node\\node.exe',
      argsPrefix: ['C:\\runtime\\pnpm.cjs'],
      shell: false,
    }
    runPnpm(runner, ['run', 'build'], { cwd: 'C:\\app' }, spawn)
    expect(spawn).toHaveBeenCalledWith(
      runner.command,
      [...runner.argsPrefix, 'run', 'build'],
      expect.objectContaining({ cwd: 'C:\\app', shell: false }),
    )
  })
})
