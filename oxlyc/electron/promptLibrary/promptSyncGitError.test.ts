import { expect, it } from 'vitest'
import { formatPromptSyncGitError } from './promptSyncGitError'

it('preserves an expired-credential reason and identifies the failed phase', () => {
  const result = formatPromptSyncGitError('push', [
    'remote: Your Credentials have Expired.', 'remote: 您的访问凭证已经过期。', 'remote:',
    'remote: trace-id: test-trace', 'remote: token: aP***test***1H',
    "fatal: unable to access 'https://cnb.cool/team/repo.git/': The requested URL returned error: 400",
  ].join('\n'))
  expect(result).toContain('Git 推送失败')
  expect(result).toContain('凭据已过期')
  expect(result).toContain('Your Credentials have Expired')
  expect(result).toContain('error: 400')
  expect(result).not.toMatch(/test-trace|aP|1H|token:/)
})

it('redacts URLs, tokens and headers before exposing the error', () => {
  const result = formatPromptSyncGitError('fetch', [
    'fatal: https://alice:example-password@cnb.cool/repo.git?access_token=example-token',
    'Authorization: Basic example-authorization', 'password=example-secret token=example-other',
  ].join('\n'))
  expect(result).toContain('Git 拉取失败')
  expect(result).not.toMatch(/alice|example-password|example-token|example-authorization|example-secret|example-other/)
})

it('does not call every HTTP 400 an expired login and keeps push retry diagnostics', () => {
  expect(formatPromptSyncGitError('push', 'fatal: HTTP 400')).not.toContain('凭据已过期')
  expect(formatPromptSyncGitError('push', 'rejected: non-fast-forward; fetch first')).toContain('non-fast-forward')
  expect(formatPromptSyncGitError('config', '')).toContain('Git 准备失败')
})
