import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { promptSyncQr } from './promptSyncQr'

const mock = vi.hoisted(() => ({ call: vi.fn(), login: vi.fn(), home: '' }))
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({ Client: class {
  connect = async () => {}
  close = async () => {}
  callTool = mock.call
} }))
vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({ StdioClientTransport: class {
  constructor(options: { cwd: string; env: NodeJS.ProcessEnv }) {
    mock.home = options.cwd
    expect(options.env.USERPROFILE).toBe(options.cwd)
    expect(options.env.HOME).toBe(options.cwd)
    expect(options.env.CNB_TOKEN).toBeUndefined()
  }
} }))
vi.mock('../runtime/nodeRuntime', () => ({ nodeRuntimeEnvironment: (env: object) => env, resolveNodeRuntime: () => process.execPath }))
vi.mock('./promptSyncAccount', () => ({ loginPromptSync: mock.login }))

const remote = 'https://cnb.cool/test/prompt.git'
const link = 'https://cnb.cool/oauth2/device/verify?user_code=fixture'
const sender = Object.assign(new EventEmitter(), { id: 1 }) as unknown as WebContents
beforeEach(() => { mock.call.mockReset(); mock.login.mockReset() })

it('checks repository access for the new device session and disposes its credentials', async () => {
  const id = randomUUID()
  mock.call.mockResolvedValue({ content: [{ type: 'text', text: link }] })
  expect(await promptSyncQr(sender, { kind: 'start', remote, id })).toMatchObject({ url: link })
  expect(await promptSyncQr(sender, { kind: 'poll', remote, id })).toMatchObject({ state: 'waiting' })
  fs.mkdirSync(path.join(mock.home, '.cnb'))
  const expiry = Math.floor(Date.now() / 1000) + 3600
  fs.writeFileSync(path.join(mock.home, '.cnb/token'), JSON.stringify({ auths: { 'cnb.cool': { access_token: 'test-access', expires_at: expiry } } }))
  expect(await promptSyncQr(sender, { kind: 'poll', remote, id })).toEqual({ ok: true, state: 'complete' })
  expect(mock.login).toHaveBeenCalledWith(remote, 'cnb', 'test-access', expect.any(AbortSignal), expiry * 1000)
  expect(fs.existsSync(mock.home)).toBe(false)
})

it('cancels the device session and rejects subsequent polls', async () => {
  const id = randomUUID()
  mock.call.mockResolvedValue({ content: [{ type: 'text', text: link }] })
  await promptSyncQr(sender, { kind: 'start', remote, id })
  await promptSyncQr(sender, { kind: 'cancel', remote, id })
  await expect(promptSyncQr(sender, { kind: 'poll', remote, id })).rejects.toThrow('失效')
  expect(mock.login).not.toHaveBeenCalled()
  expect(fs.existsSync(mock.home)).toBe(false)
})

it('rejects an off-site authorization link and cleans the session', async () => {
  mock.call.mockResolvedValue({ content: [{ type: 'text', text: 'https://cnb.cool.example/oauth2/device/verify?user_code=x' }] })
  await expect(promptSyncQr(sender, { kind: 'start', remote, id: randomUUID() })).rejects.toThrow('链接')
  expect(fs.existsSync(mock.home)).toBe(false)
})
