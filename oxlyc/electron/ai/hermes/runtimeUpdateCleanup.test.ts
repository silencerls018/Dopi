import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { promises as fs } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installHermesRuntimeUpdate, pruneInactiveSourceCaches, includeHermesDesktopUpdate } from './runtimeUpdate'
import { OXLYC_APPROVED_HERMES } from './runtimeUpdateChannels'
import { HermesRuntimeManager } from './runtimeManager'
import { prepareHermesUpdateCandidate } from './runtimeUpdateCandidate'
import { prepareHermesDesktopUpdate } from './runtimeDesktopUpdate'
import { hermesDesktopUpdateState } from './runtimeDesktopRelease'
const { desktop } = vi.hoisted(() => ({ desktop: { commit: vi.fn(), rollback: vi.fn(), dispose: vi.fn() } }))
vi.mock('./runtimeDesktopUpdate', () => ({ prepareHermesDesktopUpdate: vi.fn(async () => desktop) }))
vi.mock('./runtimeDesktopRelease', () => ({ hermesAppRoot: 'C:/test/oxlyc', hermesDesktopUpdateState: vi.fn(async () => ({ version: '0.21.0', required: true })) }))

const currentSha = 'a'.repeat(40)
const previousSha = 'b'.repeat(40)
const lockedSha = 'c'.repeat(40)
const removableSha = 'd'.repeat(40)
vi.mock('./runtimeUpdateCandidate', async (importOriginal) => ({
  ...await importOriginal<typeof import('./runtimeUpdateCandidate')>(),
  prepareHermesUpdateCandidate: vi.fn(async () => ({ python: 'C:/candidate/Scripts/python.exe', dispose: vi.fn(async () => undefined) })),
}))

vi.mock('./runtimeManager', async (importOriginal) => ({
  ...await importOriginal<typeof import('./runtimeManager')>(),
  hermesRuntimeManager: {},
  resolveManagedHermesLaunch: () => ({ command: 'C:/test/runtime/venv/Scripts/python.exe', cwd: 'C:/test/source' }),
}))
vi.mock('./runtimeUpdateMarker', () => ({
  hermesRuntimeUpdateMarkerPath: () => 'C:/test/runtime/venv/marker.json',
  readHermesRuntimeUpdateMarker: () => ({ sha: 'b'.repeat(40), version: '0.21.0', source: 'editable-archive' }),
}))
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>()
  const { promisify } = await import('node:util')
  const execFile = Object.assign(vi.fn(), {
    [promisify.custom]: vi.fn(async () => ({ stdout: '0.22.0', stderr: '' })),
  })
  return { ...actual, execFile, spawn: vi.fn(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() })
    queueMicrotask(() => child.emit('exit', 0))
    return child
  }) }
})

describe('Hermes cache cleanup cannot roll back a verified update', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    desktop.commit.mockResolvedValue(undefined); desktop.rollback.mockResolvedValue(undefined); desktop.dispose.mockResolvedValue(undefined)
    let versionReads = 0
    vi.mocked((execFile as unknown as Record<symbol, () => Promise<{ stdout: string; stderr: string }>>)[promisify.custom])
      .mockImplementation(async () => ({ stdout: versionReads++ === 0 ? '0.21.0' : '0.22.0', stderr: '' }))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(fs, 'stat').mockResolvedValue({ isFile: () => true } as Awaited<ReturnType<typeof fs.stat>>)
    vi.spyOn(fs, 'readFile').mockResolvedValue('version = "0.21.5"')
    vi.spyOn(fs, 'writeFile').mockResolvedValue(undefined)
    vi.spyOn(fs, 'rename').mockResolvedValue(undefined)
    const entries = [currentSha, previousSha, OXLYC_APPROVED_HERMES.sha, lockedSha, removableSha, 'not-a-version']
      .map((name) => ({ name, isDirectory: () => true }))
    vi.spyOn(fs, 'readdir').mockResolvedValue(entries as never)
    vi.spyOn(fs, 'rm').mockImplementation(async (target) => {
      if (String(target).endsWith(lockedSha)) throw Object.assign(new Error('resource busy or locked'), { code: 'EBUSY' })
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('streams source preparation progress and surfaces the failure before pausing Hermes', async () => {
    vi.mocked(fs.stat).mockRejectedValueOnce(new Error('cache is empty'))
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
    vi.mocked(spawn).mockImplementationOnce(() => {
      queueMicrotask(() => {
        child.stdout.end('正在下载 Hermes 官方源码，已收到 12.0 MiB\n')
        child.stderr.end('Hermes 源码准备失败：连接超时。\n')
        child.emit('close', 1)
      })
      return child as unknown as ReturnType<typeof spawn>
    })
    const emit = vi.fn()
    const manager = { cancelUpdatePreparation: vi.fn(), pauseForUpdate: vi.fn() }
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, emit, manager as unknown as HermesRuntimeManager)
    expect(result).toEqual({ ok: false, error: 'Hermes 源码准备失败：连接超时。' })
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('12.0 MiB') }))
    expect(manager.pauseForUpdate).not.toHaveBeenCalled()
  })

  it.each([false, true])('uses the real manager update gate through restart and rollback (rollback=%s)', async rollback => {
    const manager = new HermesRuntimeManager({ env: { API_SERVER_KEY: 'isolated-update-test' } })
    vi.spyOn(manager, 'verifyUpdateCandidate').mockResolvedValue(undefined)
    const restart = vi.spyOn(manager, 'restart')
    const verification = vi.spyOn(manager, 'verifyUpdateCompatibility').mockImplementation(async () => {
      manager.assertPortableInvocationAllowed()
      await manager.createClient()
      if (rollback && verification.mock.calls.length === 1) throw new Error('candidate API incompatible')
    })
    desktop.commit.mockImplementation(async () => {
      expect(() => manager.assertPortableInvocationAllowed()).toThrow('正在切换版本')
    })
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, event => {
      if (event.percent === 96 || event.percent === 99) {
        expect(() => manager.assertPortableInvocationAllowed()).toThrow('正在切换版本')
      }
    }, manager)
    expect(result).toEqual(rollback
      ? { ok: false, error: expect.stringMatching(/^candidate API incompatible.*已自动恢复更新前的 Hermes 核心。$/) }
      : { ok: true, version: '0.22.0' })
    expect(verification).toHaveBeenCalledTimes(rollback ? 2 : 1)
    expect(restart).not.toHaveBeenCalled()
    manager.assertPortableInvocationAllowed()
    await manager.suspendForUpdate()
  })

  it('offers same-release UI repair on an older stable channel without downgrading the Agent', async () => {
    const result = await includeHermesDesktopUpdate({ channel: 'stable', available: false, currentVersion: '0.22.2', currentSha,
      latestVersion: '0.22.1', latestSha: previousSha, source: 'github' })
    expect(result).toMatchObject({ available: true, latestVersion: '0.22.2', latestSha: currentSha, desktopUpdateRequired: true })
    expect(hermesDesktopUpdateState).toHaveBeenCalledWith({ version: '0.22.2', sha: currentSha })
    vi.mocked(hermesDesktopUpdateState).mockResolvedValueOnce({ version: '0.22.2', required: false })
    expect(await includeHermesDesktopUpdate({ ...result, available: false })).toMatchObject({ available: false, desktopUpdateRequired: false })
  })

  it('repairs only the UI when the installed backend already matches, leaving live tasks and pip alone', async () => {
    const manager = { prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(),
      verifyUpdateCandidate: vi.fn(), suspendForUpdate: vi.fn(), restartForUpdateValidation: vi.fn(), verifyUpdateCompatibility: vi.fn() }
    const result = await installHermesRuntimeUpdate({ channel: 'latest', available: true, currentVersion: '0.21.0',
      latestVersion: '0.21.0', currentSha: previousSha, latestSha: previousSha, source: 'github' }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result).toEqual({ ok: true, version: '0.21.0' })
    expect(desktop.commit).toHaveBeenCalledOnce()
    expect(manager.pauseForUpdate).not.toHaveBeenCalled()
    expect(manager.restartForUpdateValidation).not.toHaveBeenCalled()
    expect(prepareHermesUpdateCandidate).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.readdir).not.toHaveBeenCalled()
  })

  it('leaves the backend alone when building the matching UI fails', async () => {
    vi.mocked(prepareHermesDesktopUpdate).mockRejectedValueOnce(new Error('incompatible model picker\nAPI_SERVER_KEY=test-secret'))
    const manager = { prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(),
      verifyUpdateCandidate: vi.fn(), suspendForUpdate: vi.fn(), restartForUpdateValidation: vi.fn() }
    const result = await installHermesRuntimeUpdate({ channel: 'latest', available: true, currentVersion: '0.21.0',
      latestVersion: '0.22.0', currentSha: previousSha, latestSha: currentSha, source: 'github' }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('incompatible model picker') })
    expect(result).toMatchObject({ error: expect.not.stringContaining('test-secret') })
    expect(manager.pauseForUpdate).not.toHaveBeenCalled()
    expect(prepareHermesUpdateCandidate).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
  })

  it('rolls back the UI and backend when final UI publication fails after backend acceptance', async () => {
    desktop.commit.mockRejectedValueOnce(new Error('UI selection write failed'))
    const manager = { prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(),
      verifyUpdateCandidate: vi.fn(), suspendForUpdate: vi.fn(), restartForUpdateValidation: vi.fn(), verifyUpdateCompatibility: vi.fn() }
    const result = await installHermesRuntimeUpdate({ channel: 'latest', available: true, currentVersion: '0.21.0',
      latestVersion: '0.22.0', currentSha: previousSha, latestSha: currentSha, source: 'github' }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('UI selection write failed') })
    expect(desktop.rollback).toHaveBeenCalledOnce()
    expect(manager.restartForUpdateValidation).toHaveBeenCalledTimes(2)
    expect(desktop.commit.mock.invocationCallOrder[0]).toBeGreaterThan(manager.restartForUpdateValidation.mock.invocationCallOrder[0])
  })

  it('rejects a stale downgrade request before downloading or stopping the current runtime', async () => {
    const manager = { verifyUpdateCandidate: vi.fn(), prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn(), restartForUpdateValidation: vi.fn() }
    const result = await installHermesRuntimeUpdate({
      channel: 'stable', available: true, currentVersion: '0.20.0', latestVersion: '0.20.1',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('已阻止降级') })
    expect(manager.suspendForUpdate).not.toHaveBeenCalled()
    expect(manager.verifyUpdateCandidate).not.toHaveBeenCalled()
    expect(manager.restartForUpdateValidation).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.writeFile).not.toHaveBeenCalled()
  })

  it('leaves the current runtime running when the candidate preflight fails', async () => {
    const manager = {
      verifyUpdateCandidate: vi.fn().mockRejectedValue(new Error('candidate has no API server')),
      prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn(), restartForUpdateValidation: vi.fn(), verifyUpdateCompatibility: vi.fn(),
    }
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.5', latestVersion: '0.21.6',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result).toMatchObject({ ok: false, error: 'candidate has no API server' })
    expect(manager.suspendForUpdate).not.toHaveBeenCalled()
    expect(manager.restartForUpdateValidation).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.writeFile).not.toHaveBeenCalled()
  })

  it('keeps rollback sources, skips a locked cache and still cleans other caches', async () => {
    await expect(pruneInactiveSourceCaches('python.exe', currentSha, previousSha)).resolves.toBeUndefined()
    const removed = vi.mocked(fs.rm).mock.calls.map(([target]) => String(target))
    expect(removed).toHaveLength(2)
    expect(removed.some((target) => target.endsWith(lockedSha))).toBe(true)
    expect(removed.some((target) => target.endsWith(removableSha))).toBe(true)
  })

  it('never stops the live runtime when isolated dependency installation fails', async () => {
    vi.mocked(prepareHermesUpdateCandidate).mockRejectedValueOnce(new Error('candidate dependencies conflict'))
    const manager = { prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(),
      verifyUpdateCandidate: vi.fn(), suspendForUpdate: vi.fn(), restartForUpdateValidation: vi.fn() }
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result).toEqual({ ok: false, error: 'candidate dependencies conflict' })
    expect(manager.pauseForUpdate).not.toHaveBeenCalled()
    expect(manager.suspendForUpdate).not.toHaveBeenCalled()
    expect(spawn).not.toHaveBeenCalled()
    expect(fs.writeFile).not.toHaveBeenCalled()
  })

  it('reports success without restarting or rolling back again when cleanup fails', async () => {
    const manager = { verifyUpdateCandidate: vi.fn().mockResolvedValue(undefined),
      prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn().mockResolvedValue(undefined),
      restartForUpdateValidation: vi.fn().mockResolvedValue(undefined),
      verifyUpdateCompatibility: vi.fn().mockResolvedValue(undefined),
    }
    const emit = vi.fn()
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, emit, manager as unknown as HermesRuntimeManager)
    expect(result).toEqual({ ok: true, version: '0.22.0' })
    expect(manager.restartForUpdateValidation).toHaveBeenCalledTimes(1)
    expect(manager.suspendForUpdate).toHaveBeenCalledTimes(1)
    expect(manager.verifyUpdateCandidate).toHaveBeenCalledWith(expect.any(String), 'C:/candidate/Scripts/python.exe')
    expect(manager.verifyUpdateCandidate.mock.invocationCallOrder[0]).toBeLessThan(manager.prepareForUpdate.mock.invocationCallOrder[0])
    expect(vi.mocked(prepareHermesDesktopUpdate).mock.invocationCallOrder[0]).toBeLessThan(manager.prepareForUpdate.mock.invocationCallOrder[0])
    expect(desktop.commit.mock.invocationCallOrder[0]).toBeGreaterThan(manager.restartForUpdateValidation.mock.invocationCallOrder[0])
    expect(manager.prepareForUpdate.mock.invocationCallOrder[0]).toBeLessThan(manager.pauseForUpdate.mock.invocationCallOrder[0])
    expect(manager.pauseForUpdate.mock.invocationCallOrder[0]).toBeLessThan(manager.suspendForUpdate.mock.invocationCallOrder[0])
    expect(emit.mock.calls.at(-1)?.[0]).toMatchObject({ phase: 'completed', percent: 100 })
    expect(emit.mock.calls.some(([event]) => event.phase === 'error')).toBe(false)
  })

  it('still rolls back an incompatible runtime before any cache cleanup', async () => {
    const manager = { verifyUpdateCandidate: vi.fn().mockResolvedValue(undefined),
      prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn().mockResolvedValue(undefined),
      restartForUpdateValidation: vi.fn().mockRejectedValueOnce(new Error('missing API')).mockResolvedValue(undefined),
    }
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result.ok).toBe(false)
    expect(manager.restartForUpdateValidation).toHaveBeenCalledTimes(2)
    expect(result).toMatchObject({ error: expect.stringContaining('已自动恢复更新前') })
    expect(fs.readdir).not.toHaveBeenCalled()
  })

  it('restores the previous source even when pip fails after partially changing the environment', async () => {
    vi.mocked(spawn).mockImplementationOnce(() => {
      const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() })
      queueMicrotask(() => child.emit('exit', 1))
      return child as never
    })
    const manager = { verifyUpdateCandidate: vi.fn().mockResolvedValue(undefined),
      prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn().mockResolvedValue(undefined), restartForUpdateValidation: vi.fn().mockResolvedValue(undefined),
      verifyUpdateCompatibility: vi.fn().mockResolvedValue(undefined),
    }
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result.ok).toBe(false)
    expect(manager.suspendForUpdate).toHaveBeenCalledTimes(2)
    expect(manager.restartForUpdateValidation).toHaveBeenCalledTimes(1)
    expect(vi.mocked(spawn).mock.calls.at(-1)?.[1]).toContainEqual(expect.stringContaining(previousSha))
  })

  it('does not claim recovery succeeded when the restored management API is broken', async () => {
    const manager = { verifyUpdateCandidate: vi.fn().mockResolvedValue(undefined),
      prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn().mockResolvedValue(undefined), restartForUpdateValidation: vi.fn().mockRejectedValue(new Error('/api/skills unavailable')),
    }
    const emit = vi.fn()
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, emit, manager as unknown as HermesRuntimeManager)
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining('自动恢复失败') })
    expect(result).not.toMatchObject({ error: expect.stringContaining('已自动恢复更新前') })
    expect(manager.restartForUpdateValidation).toHaveBeenCalledTimes(2)
    expect(emit.mock.calls.some(([event]) => event.phase === 'completed')).toBe(false)
  })

  it('uses the checked commit archive for Git installs and retains the old checkout', async () => {
    const manager = { verifyUpdateCandidate: vi.fn().mockResolvedValue(undefined),
      prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn().mockResolvedValue(undefined), restartForUpdateValidation: vi.fn().mockResolvedValue(undefined),
      verifyUpdateCompatibility: vi.fn().mockResolvedValue(undefined),
    }
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'git',
    }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result.ok).toBe(true)
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(vi.mocked(spawn).mock.calls[0]?.[1]).toContainEqual(expect.stringContaining(currentSha))
    expect(vi.mocked(spawn).mock.calls[0]?.[1]).not.toContain('hermes_cli.main')
    expect(fs.writeFile).toHaveBeenCalledWith(expect.any(String), expect.stringContaining('editable-archive'), 'utf8')
  })

  it('leaves the running service alone if the prepared manifest is missing', async () => {
    vi.mocked(fs.stat).mockRejectedValue(new Error('source unavailable'))
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() })
    vi.mocked(spawn).mockImplementationOnce(() => {
      queueMicrotask(() => { child.stdout.end(); child.stderr.end(); child.emit('close', 0) })
      return child as unknown as ReturnType<typeof spawn>
    })
    const manager = { verifyUpdateCandidate: vi.fn().mockResolvedValue(undefined),
      prepareForUpdate: vi.fn(), pauseForUpdate: vi.fn(), cancelUpdatePreparation: vi.fn(), suspendForUpdate: vi.fn(), restartForUpdateValidation: vi.fn(), verifyUpdateCompatibility: vi.fn(),
    }
    const result = await installHermesRuntimeUpdate({
      channel: 'latest', available: true, currentVersion: '0.21.0', latestVersion: '0.22.0',
      currentSha: previousSha, latestSha: currentSha, source: 'github',
    }, vi.fn(), manager as unknown as HermesRuntimeManager)
    expect(result).toEqual({ ok: false, error: 'Hermes 源码准备后缺少 pyproject.toml。' })
    expect(manager.suspendForUpdate).not.toHaveBeenCalled()
    expect(manager.restartForUpdateValidation).not.toHaveBeenCalled()
    expect(prepareHermesUpdateCandidate).not.toHaveBeenCalled()
  })
})
