import { expect, it } from 'vitest'
import { promptSyncGitEnv } from './promptSyncNetwork'

it('bypasses inherited proxies for CNB without changing the parent or other hosts', () => {
  const base = {
    HTTP_PROXY: 'http://127.0.0.1:3067', HTTPS_PROXY: 'http://127.0.0.1:3067',
    ALL_PROXY: 'socks5://127.0.0.1:10808', NO_PROXY: ' localhost ,private.test',
    no_proxy: 'internal.test,localhost', PATH: 'keep', GIT_TERMINAL_PROMPT: '1',
  }
  const before = { ...base }
  const env = promptSyncGitEnv('https://cnb.cool/oclyc/newoxlyc.git', base)
  expect(env).toEqual({ ...base, GIT_TERMINAL_PROMPT: '0',
    NO_PROXY: 'localhost,private.test,internal.test,cnb.cool',
    no_proxy: 'localhost,private.test,internal.test,cnb.cool' })
  expect(base).toEqual(before)
})

it.each([
  'https://github.com/example/prompts.git', 'https://cnb.cool.example/repo.git',
  'https://example.com/cnb.cool/repo.git', 'https://cnb.cool:8443/repo.git',
  'http://cnb.cool/repo.git', 'C:\\isolated-test\\remote.git',
])('preserves network preferences for a custom target: %s', remote => {
  const base = { HTTPS_PROXY: 'http://127.0.0.1:3067', NO_PROXY: 'private.test', no_proxy: 'other.test' }
  expect(promptSyncGitEnv(remote, base)).toEqual({ ...base, GIT_TERMINAL_PROMPT: '0' })
})

it('retains an existing wildcard bypass', () => {
  expect(promptSyncGitEnv('https://cnb.cool/team/repo.git', { no_proxy: '*' }))
    .toMatchObject({ NO_PROXY: '*,cnb.cool', no_proxy: '*,cnb.cool' })
})
