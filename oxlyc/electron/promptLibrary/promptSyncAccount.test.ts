import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loginPromptSync, logoutPromptSync, promptSyncAccountStatus, promptTransferConfig } from './promptSyncAccount'
import { promptGitExecutable } from './promptSyncGitSetup'

const request = vi.hoisted(() => vi.fn<typeof fetch>())
const available = vi.hoisted(() => vi.fn(async () => true))
const encrypt = vi.hoisted(() => vi.fn(async (value: string) => Buffer.from(value).reverse()))
const decrypt = vi.hoisted(() => vi.fn(async (value: Buffer) => ({ result: Buffer.from(value).reverse().toString(), shouldReEncrypt: false })))
const nodeRequest = vi.fn<typeof fetch>()

vi.mock('electron', () => ({ app: {}, net: { fetch: request }, safeStorage: {
  isAsyncEncryptionAvailable: available, getSelectedStorageBackend: () => 'gnome_libsecret',
  encryptStringAsync: encrypt, decryptStringAsync: decrypt,
} }))

const remote = 'https://cnb.cool/team/prompts.git'
const token = 'unit-test-only'
let root: string

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-account-test-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  vi.stubGlobal('fetch', nodeRequest)
})
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); request.mockReset(); nodeRequest.mockReset()
  fs.rmSync(root, { force: true, recursive: true })
})

it('verifies push-service access and scopes the encrypted login and real Git header to one repository', async () => {
  request.mockResolvedValue(new Response(null, { headers: { 'content-type': 'application/x-git-receive-pack-advertisement' } }))
  await loginPromptSync(remote, '', ' ' + token + '\r\n')
  const [url, options] = request.mock.calls[0]
  expect(String(url)).toBe(remote + '/info/refs?service=git-receive-pack')
  const header = 'Basic ' + Buffer.from('cnb:' + token).toString('base64')
  expect(options).toMatchObject({ credentials: 'omit', redirect: 'manual', headers: { Authorization: header } })
  expect(nodeRequest).not.toHaveBeenCalled()
  expect(promptSyncAccountStatus(remote)).toEqual({ username: 'cnb', readOnly: false })
  const dir = path.join(root, 'prompt-sync-accounts')
  expect(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8')).not.toContain(token)
  const { args, env } = await promptTransferConfig(remote)
  expect(args.join(' ')).not.toContain(header)
  const lookup = (target: string) => execFileSync(promptGitExecutable(), [...args, 'config', '--get-urlmatch', 'http.extraHeader', target],
    { env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  expect(lookup(remote)).toBe('Authorization: ' + header)
  expect((await promptTransferConfig('https://cnb.cool/team/other.git')).args).toEqual([])
  logoutPromptSync(remote)
  expect(promptSyncAccountStatus(remote).username).toBeNull()
  expect((await promptTransferConfig(remote)).env).toEqual({})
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
  expect(request.mock.calls[2][1]?.credentials).toBe('omit')
})

it('keeps the existing HTTPS verification transport for other origins', async () => {
  const custom = 'https://cnb.cool:8443/team/prompts.git'
  nodeRequest.mockResolvedValue(new Response(null, { headers: { 'content-type': 'application/x-git-receive-pack-advertisement' } }))
  await loginPromptSync(custom, 'owner', token)
  expect(String(nodeRequest.mock.calls[0][0])).toBe(custom + '/info/refs?service=git-receive-pack')
  expect(request).not.toHaveBeenCalled()
  expect(promptSyncAccountStatus(custom)).toEqual({ username: 'owner', readOnly: false })
})

it('aborts the pending Git request and preserves credentials when QR login is cancelled', async () => {
  const savedToken = 'previous-account-token'
  request.mockResolvedValueOnce(new Response(null, { headers: { 'content-type': 'application/x-git-receive-pack-advertisement' } }))
  await loginPromptSync(remote, 'cnb', savedToken)
  const previous = await promptTransferConfig(remote)
  request.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
    const signal = options?.signal
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const controller = new AbortController()
  const pending = loginPromptSync(remote, 'cnb', token, controller.signal)
  const rejected = expect(pending).rejects.toThrow('无法连接仓库验证登录')
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(2))
  controller.abort()
  await rejected
  expect(request.mock.calls[1][1]?.signal?.aborted).toBe(true)
  expect(await promptTransferConfig(remote)).toEqual(previous)
})

it('does not save late credentials after logout during encryption', async () => {
  request.mockResolvedValue(new Response(null, { headers: { 'content-type': 'application/x-git-receive-pack-advertisement' } }))
  let finish!: (cipher: Buffer) => void
  encrypt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const login = loginPromptSync(remote, 'cnb', token)
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  logoutPromptSync(remote)
  finish(Buffer.from('cipher'))
  await expect(login).rejects.toThrow('已取消')
  expect(promptSyncAccountStatus(remote).username).toBeNull()
})

it('retains encrypted access while the OS keychain is locked and refuses new logins', async () => {
  request.mockResolvedValue(new Response(null, { headers: { 'content-type': 'application/x-git-receive-pack-advertisement' } }))
  await loginPromptSync(remote, 'cnb', token)
  const previous = await promptTransferConfig(remote)
  available.mockResolvedValueOnce(false).mockResolvedValueOnce(false)
  await expect(promptTransferConfig(remote)).rejects.toThrow('安全存储不可用')
  await expect(loginPromptSync(remote, 'cnb', 'other')).rejects.toThrow('安全存储不可用')
  expect(request).toHaveBeenCalledOnce()
  expect(await promptTransferConfig(remote)).toEqual(previous)
})

it('does not return Git authorization after logout during decryption', async () => {
  request.mockResolvedValue(new Response(null, { headers: { 'content-type': 'application/x-git-receive-pack-advertisement' } }))
  await loginPromptSync(remote, 'cnb', token)
  let finish!: (value: { result: string; shouldReEncrypt: boolean }) => void
  decrypt.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const config = promptTransferConfig(remote)
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
  logoutPromptSync(remote)
  finish({ result: token, shouldReEncrypt: false })
  await expect(config).rejects.toThrow('账号已变更')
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
