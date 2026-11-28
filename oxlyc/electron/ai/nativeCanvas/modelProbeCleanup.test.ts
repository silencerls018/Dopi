import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanupModelProbeDirectory } from './modelProbeCleanup'

afterEach(() => vi.restoreAllMocks())

it('removes only its own temporary probe and bounds Windows handle retries', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'oxlyc-gemini-models-'))
  const rm = vi.spyOn(fs, 'rm')
  await cleanupModelProbeDirectory(directory, 'gemini')
  expect(rm).toHaveBeenCalledWith(path.resolve(directory), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  await expect(fs.stat(directory)).rejects.toMatchObject({ code: 'ENOENT' })
})

it.each(['EPERM', 'EBUSY'])('does not reject detection when cleanup fails with %s', async code => {
  vi.spyOn(fs, 'rm').mockRejectedValue(Object.assign(new Error('held handle'), { code }))
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  await expect(cleanupModelProbeDirectory(path.join(os.tmpdir(), 'oxlyc-gemini-models-isolated-test'), 'gemini')).resolves.toBeUndefined()
  expect(warning).toHaveBeenCalledWith(expect.stringContaining(code))
})

it('refuses temp root, nested directories, other clients and project paths', async () => {
  const rm = vi.spyOn(fs, 'rm').mockResolvedValue()
  for (const directory of [os.tmpdir(), path.join(os.tmpdir(), 'oxlyc-gemini-models-'),
    path.join(os.tmpdir(), 'project', 'oxlyc-gemini-models-test'), path.join(os.tmpdir(), 'oxlyc-minimax-models-test'),
    path.join(os.tmpdir(), '..', 'oxlyc-gemini-models-test')]) await cleanupModelProbeDirectory(directory, 'gemini')
  expect(rm).not.toHaveBeenCalled()
})
