import { existsSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs/promises', () => ({ rm: vi.fn() }))
vi.mock('./runtimeDependencies', () => ({
  assertHermesMcpDependencies: vi.fn(), assertHermesDesktopImports: vi.fn(), assertHermesGatewayConfiguration: vi.fn(),
}))
import { HermesRuntimeManager } from './runtimeManager'

afterEach(() => {
  for (const [directory] of vi.mocked(rm).mock.calls) rmSync(directory, { recursive: true, force: true })
  vi.restoreAllMocks()
  vi.mocked(rm).mockReset()
})

describe('candidate validation cleanup', () => {
  it('retains the candidate profile and marks its program slot when process termination fails', async () => {
    vi.spyOn(HermesRuntimeManager.prototype, 'verifyUpdateCompatibility').mockRejectedValue(new Error('candidate management API failed'))
    const failure = new Error('owned process termination failed')
    let retainedHome = ''
    vi.spyOn(HermesRuntimeManager.prototype, 'suspendForUpdate').mockImplementation(async function (this: HermesRuntimeManager) {
      retainedHome = (this as unknown as { options: { homeDir: string } }).options.homeDir
      throw failure
    })
    const manager = new HermesRuntimeManager({ env: { OXLYC_HERMES_PYTHON: path.resolve('python.exe'), OXLYC_HERMES_SOURCE_DIR: path.resolve('candidate') }, exists: () => true })
    try {
      await expect(manager.verifyUpdateCandidate('/candidate')).rejects.toMatchObject({
        message: 'HERMES_CANDIDATE_PROCESS_CLEANUP_FAILED', preserveCandidate: true, cause: failure,
      })
      expect(rm).not.toHaveBeenCalled()
      expect(existsSync(retainedHome)).toBe(true)
    } finally {
      if (retainedHome && path.basename(retainedHome).startsWith('oxlyc-hermes-candidate-')) rmSync(retainedHome, { recursive: true, force: true })
    }
  })
  for (const validationError of [undefined, new Error('candidate management API failed')]) {
    it(validationError ? 'preserves the API error if cleanup is locked' : 'accepts a healthy candidate if cleanup is locked', async () => {
      vi.mocked(rm).mockRejectedValue(Object.assign(new Error('locked'), { code: 'EPERM' }))
      const warning = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      const verify = vi.spyOn(HermesRuntimeManager.prototype, 'verifyUpdateCompatibility')
      if (validationError) verify.mockRejectedValue(validationError)
      else verify.mockResolvedValue()
      vi.spyOn(HermesRuntimeManager.prototype, 'createClientForRole').mockResolvedValue({
        probe: async () => ({ compatibility: { compatible: true } }),
      } as never)
      vi.spyOn(HermesRuntimeManager.prototype, 'requestProfileDesktopRpc').mockResolvedValue({})
      const stop = vi.spyOn(HermesRuntimeManager.prototype, 'suspendForUpdate').mockResolvedValue()
      const manager = new HermesRuntimeManager({ env: { OXLYC_HERMES_PYTHON: path.resolve('python.exe'), OXLYC_HERMES_SOURCE_DIR: path.resolve('candidate') }, exists: () => true })
      const result = manager.verifyUpdateCandidate('/candidate')
      if (validationError) await expect(result).rejects.toBe(validationError)
      else await expect(result).resolves.toBeUndefined()
      expect(stop).toHaveBeenCalledOnce()
      expect(rm).toHaveBeenCalledWith(expect.stringContaining('oxlyc-hermes-candidate-'), {
        recursive: true, force: true, maxRetries: 5, retryDelay: 200,
      })
      expect(warning).toHaveBeenCalledOnce()
    })
  }
})
