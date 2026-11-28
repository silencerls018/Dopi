import { beforeEach, expect, it, vi } from 'vitest'
import { installPromptGit } from './promptSyncGitSetup'

const { run, openPage } = vi.hoisted(() => ({ run: vi.fn(), openPage: vi.fn() }))
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util')
  return { execFile: Object.assign(vi.fn(), { [promisify.custom]: run }) }
})
vi.mock('electron', () => ({ shell: { openExternal: openPage } }))
beforeEach(() => { run.mockReset(); openPage.mockReset() })

it('skips installation when Git is already usable', async () => {
  run.mockResolvedValue({ stdout: 'git version 2.50' })
  expect(await installPromptGit()).toBe(true)
  expect(run).toHaveBeenCalledTimes(1)
  expect(openPage).not.toHaveBeenCalled()
})

it.skipIf(process.platform !== 'win32')('installs the exact Windows Git package once and rechecks the executable', async () => {
  run.mockRejectedValueOnce(new Error('ENOENT')).mockResolvedValueOnce({ stdout: '' })
    .mockResolvedValueOnce({ stdout: 'git version 2.50' })
  expect(await Promise.all([installPromptGit(), installPromptGit()])).toEqual([true, true])
  expect(run.mock.calls[1][0]).toBe('winget.exe')
  expect(run.mock.calls[1][1]).toEqual(expect.arrayContaining(['--id', 'Git.Git', '--exact', '--source', 'winget']))
  expect(openPage).not.toHaveBeenCalled()
})

it('opens the official installer when a package manager cannot install Git', async () => {
  run.mockRejectedValue(new Error('ENOENT'))
  expect(await installPromptGit()).toBe(false)
  expect(openPage).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/git-scm\.com\/install\/(windows|mac|linux)$/))
})
