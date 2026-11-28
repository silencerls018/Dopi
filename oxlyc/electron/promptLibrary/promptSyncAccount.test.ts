import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loginPromptSync, logoutPromptSync, promptSyncAccountStatus, promptTransferConfig } from './promptSyncAccount'
import { promptGitExecutable } from './promptSyncGitSetup'

vi.mock('electron', () => ({ app: {}, safeStorage: {
  isEncryptionAvailable: () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptString: (value: string) => Buffer.from(value).reverse(),
  decryptString: (value: Buffer) => Buffer.from(value).reverse().toString(),
} }))

const remote = 'https://cnb.cool/team/prompts.git'
const token = 'unit-test-only'
let root: string
const request = vi.fn<typeof fetch>()

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-account-test-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  vi.stubGlobal('fetch', request)
})
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); request.mockReset()
  fs.rmSync(root, { force: true, recursive: true })
})

it('verifies push-service access and scopes the encrypted login and real Git header to one repository', async () => {
  request.mockResolvedValue(new Response(null, { headers: { 'content-type': 'application/x-git-receive-pack-advertisement' } }))
  await loginPromptSync(remote, '', ' ' + token + '\r\n')
  const [url, options] = request.mock.calls[0]
  expect(String(url)).toBe(remote + '/info/refs?service=git-receive-pack')
  const header = 'Basic ' + Buffer.from('cnb:' + token).toString('base64')
  expect(options).toMatchObject({ redirect: 'manual', headers: { Authorization: header } })
  expect(promptSyncAccountStatus(remote)).toEqual({ username: 'cnb', readOnly: false })
  const dir = path.join(root, 'prompt-sync-accounts')
  expect(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8')).not.toContain(token)
  const { args, env } = promptTransferConfig(remote)
  expect(args.join(' ')).not.toContain(header)
  const lookup = (target: string) => execFileSync(promptGitExecutable(), [...args, 'config', '--get-urlmatch', 'http.extraHeader', target],
    { env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  expect(lookup(remote)).toBe('Authorization: ' + header)
  expect(promptTransferConfig('https://cnb.cool/team/other.git').args).toEqual([])
  logoutPromptSync(remote)
  expect(promptSyncAccountStatus(remote).username).toBeNull()
  expect(promptTransferConfig(remote).env).toEqual({})
})

it.each([[401, 'text/plain'], [403, 'text/plain'], [302, 'text/html'], [200, 'text/html']])(
  'rejects failed authentication, redirects and web login pages (%s, %s)', async (status, type) => {
    request.mockResolvedValue(new Response(null, { status: Number(status), headers: { 'content-type': String(type) } }))
    await expect(loginPromptSync(remote, 'cnb', token)).rejects.toThrow()
    expect(promptSyncAccountStatus(remote).username).toBeNull()
  })

it('accepts a token that grants private fetch access when push is forbidden', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { headers: { 'content-type': 'application/x-git-upload-pack-advertisement' } }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
  await loginPromptSync(remote, 'cnb', token)
  expect(promptSyncAccountStatus(remote)).toEqual({ username: 'cnb', readOnly: true })
  expect(String(request.mock.calls[1][0])).toBe(remote + '/info/refs?service=git-upload-pack')
  expect(request.mock.calls[1][1]?.headers).toHaveProperty('Authorization')
  expect(request.mock.calls[2][1]?.headers).not.toHaveProperty('Authorization')
})

it('does not treat public read access as a verified login', async () => {
  request.mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValue(new Response(null, { headers: { 'content-type': 'application/x-git-upload-pack-advertisement' } }))
  await expect(loginPromptSync(remote, 'cnb', token)).rejects.toThrow('公开读取')
  expect(promptSyncAccountStatus(remote).username).toBeNull()
})

it('explains an expired CNB token without displaying the server token fragment', async () => {
  request.mockResolvedValue(new Response('Your Credentials have Expired.\ntoken: secret-fragment', { status: 400, headers: { 'content-type': 'text/plain' } }))
  await expect(loginPromptSync(remote, 'cnb', token)).rejects.toThrow(/^仓库报告访问令牌已过期，请生成新令牌后重新登录。$/)
  expect(promptSyncAccountStatus(remote).username).toBeNull()
})
