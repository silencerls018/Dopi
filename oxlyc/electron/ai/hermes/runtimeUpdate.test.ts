import { describe, expect, it } from 'vitest'
import runtimePin from '../../../hermes-runtime.json'
import desktopPin from '../../../hermes-desktop.json'
import {
  archiveUpdateAvailable,
  explainHermesUpdateError,
  redactHermesUpdateLog,
  githubCommitSha,
  githubLatestRelease,
  githubReleaseProductVersion,
  gitUpdateAvailable,
  hermesEditableInstallArgs,
  hermesRuntimeProductVersion,
  hermesTargetIsOlder,
  isOfficialHermesRemote,
} from './runtimeUpdate'
import { normalizeHermesUpdateChannel, OXLYC_APPROVED_HERMES } from './runtimeUpdateChannels'

describe('Hermes runtime update source rules', () => {
  it('uses the installed release marker when package metadata contains the development placeholder', () => {
    const marker = { sha: 'a'.repeat(40), version: '0.21.6' }
    expect(hermesRuntimeProductVersion('0.0.0', marker)).toBe('0.21.6')
    expect(hermesRuntimeProductVersion('0.21.5', marker)).toBe('0.21.5')
    expect(hermesRuntimeProductVersion('0.0.0', null)).toBe('0.0.0')
  })
  it.each(['official-release', 'editable-archive'])('uses the managed %s release when Python metadata lags behind', source => {
    const marker = { sha: 'b'.repeat(40), version: '1.0.8', source }
    expect(hermesRuntimeProductVersion('1.0.6', marker)).toBe('1.0.8')
    expect(hermesRuntimeProductVersion('1.0.6', { ...marker, sha: 'bad' })).toBe('1.0.6')
    expect(hermesRuntimeProductVersion('1.0.6', { ...marker, source: 'other' })).toBe('1.0.6')
  })
  it('keeps update diagnostics useful while removing URL credentials and API keys', () => {
    expect(redactHermesUpdateLog('https://user:secret@mirror.test/simple API_SERVER_KEY=secret Bearer token'))
      .toBe('https://[redacted]@mirror.test/simple API_SERVER_KEY=[redacted] Bearer [redacted]')
  })
  it('recognizes official GitHub HTTPS and SSH remotes', () => {
    expect(isOfficialHermesRemote('https://github.com/NousResearch/hermes-agent.git')).toBe(true)
    expect(isOfficialHermesRemote('git@github.com:NousResearch/hermes-agent.git')).toBe(true)
    expect(isOfficialHermesRemote('https://github.com/example/hermes-agent.git')).toBe(false)
  })

  it('detects commit updates even when the semantic version has not changed', () => {
    expect(gitUpdateAvailable('5cc1369fa298021f8c740de154ff8c37c30bdcc8', '61534aac4501ec9d42682c1e927c213870227185', 303)).toBe(true)
    expect(archiveUpdateAvailable('5cc1369fa298021f8c740de154ff8c37c30bdcc8', '61534aac4501ec9d42682c1e927c213870227185')).toBe(true)
  })

  it('does not claim an update for an equal or non-behind commit', () => {
    const sha = '61534aac4501ec9d42682c1e927c213870227185'
    expect(gitUpdateAvailable(sha, sha, 0)).toBe(false)
    expect(gitUpdateAvailable('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', sha, 0)).toBe(false)
    expect(archiveUpdateAvailable(sha, sha)).toBe(false)
  })

  it('defaults to the verified stable channel and exposes a pinned approved commit', () => {
    expect(normalizeHermesUpdateChannel(undefined)).toBe('stable')
    expect(normalizeHermesUpdateChannel('unexpected')).toBe('stable')
    expect(normalizeHermesUpdateChannel('latest')).toBe('latest')
    expect(OXLYC_APPROVED_HERMES).toEqual(desktopPin)
    expect(runtimePin).toMatchObject(OXLYC_APPROVED_HERMES)
    expect(OXLYC_APPROVED_HERMES.sha).toMatch(/^[a-f0-9]{40}$/u)
  })

  it('does not offer an older channel pin as an update but keeps same-version commit updates', () => {
    const current = 'a'.repeat(40)
    const target = 'b'.repeat(40)
    expect(archiveUpdateAvailable(current, target, '0.21.6', '0.21.4')).toBe(false)
    expect(archiveUpdateAvailable(current, target, '0.21.6', '0.21.6')).toBe(true)
    expect(archiveUpdateAvailable(current, target, '0.21.6', '0.22.0')).toBe(true)
    expect(hermesTargetIsOlder('0.21.10', '0.21.9')).toBe(true)
    expect(hermesTargetIsOlder('1.0.0', '0.99.0')).toBe(true)
    expect(hermesTargetIsOlder('unknown', '0.21.6')).toBe(false)
  })

  it('accepts only a full official GitHub commit SHA', () => {
    const sha = '61534aac4501ec9d42682c1e927c213870227185'
    expect(githubCommitSha(JSON.stringify({ sha }))).toBe(sha)
    expect(() => githubCommitSha('{"sha":"short"}')).toThrow('没有返回有效提交')
    expect(() => githubCommitSha('not-json')).toThrow('返回了无效数据')
  })

  it('reads the product version from an official GitHub Release, not date tags or main tip', () => {
    expect(githubReleaseProductVersion('Hermes Agent v0.21.5 (v2026.9.24)')).toBe('0.21.5')
    expect(githubReleaseProductVersion('v2026.9.24', '# Hermes Agent v0.21.5 (v2026.9.24)')).toBe('0.21.5')
    expect(() => githubReleaseProductVersion('v2026.9.24')).toThrow('没有提供有效产品版本号')

    const release = JSON.stringify({
      tag_name: 'v2026.9.24',
      name: 'Hermes Agent v0.21.5 (v2026.9.24)',
      draft: false,
      prerelease: false,
      body: 'Measured at commit f97608f178d1ffeca59860195ab7da295f7c8e5f',
    })
    expect(githubLatestRelease(release)).toEqual({ tagName: 'v2026.9.24', version: '0.21.5' })
    expect(() => githubLatestRelease('not-json')).toThrow('返回了无效数据')
    expect(() => githubLatestRelease(JSON.stringify({ tag_name: 'v2026.9.24', name: 'Nightly', draft: true }))).toThrow('不可用')
    expect(() => githubLatestRelease(JSON.stringify({ tag_name: '../evil', name: 'Hermes Agent v0.21.5' }))).toThrow('没有返回有效标签')
  })

  it('installs prepared source in editable mode instead of a git wheel build', () => {
    const args = hermesEditableInstallArgs('C:\\runtime\\hermes-source', 'C:\\runtime\\venv\\Scripts\\python.exe')
    expect(args).toEqual(expect.arrayContaining([expect.stringMatching(/install-hermes-runtime\.py$/u)]))
    expect(args).toContain('C:\\runtime\\hermes-source')
    expect(args).not.toContain('pip')
    expect(args).not.toContain('--force-reinstall')
    expect(args).not.toContain(expect.stringMatching(/^git\+/u))
  })

  it('does not diagnose or display the command echoed by execFile', () => {
    const error = new Error('Command failed: python -c "request(timeout=180)"')
    expect(explainHermesUpdateError(Object.assign(error, { killed: true }))).toBe('Hermes 更新步骤超时，请重试。')
    expect(explainHermesUpdateError(Object.assign(error, { killed: false, stderr: 'HTTP Error 404' }))).toMatch(/^HTTP Error 404（目标 Hermes/)
  })

  it('keeps the original updater error and appends a concise Chinese explanation', () => {
    expect(explainHermesUpdateError('ERROR: Failed building wheel for hermes-agent')).toBe(
      'ERROR: Failed building wheel for hermes-agent（Python 依赖构建失败）',
    )
    expect(explainHermesUpdateError('CERTIFICATE_VERIFY_FAILED')).toContain('HTTPS 证书校验失败')
    expect(explainHermesUpdateError('unknown raw failure')).toBe('unknown raw failure')
  })

})
