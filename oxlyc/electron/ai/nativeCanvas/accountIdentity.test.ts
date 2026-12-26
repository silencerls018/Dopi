import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_CANVAS_AGENTS } from '../../shared/nativeCanvas'
import type { CodexRpcFrame } from '../codexAgent/rpcClient'
import { readCanvasAccountLabel } from './accountIdentity'

const mocks = vi.hoisted(() => ({ locate: vi.fn(), spawn: vi.fn(), workbuddy: vi.fn(), label: vi.fn() }))
vi.mock('../workbuddyAgent/service', () => ({ discoverConfiguredWorkBuddyEntry: mocks.workbuddy }))
vi.mock('../workbuddyAgent/officialSdk', () => ({ workBuddyLoginLabel: mocks.label }))
vi.mock('./clientSetup', () => ({ resolveCanvasSetupEntry: mocks.locate }))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn, execFile: vi.fn() }))
vi.mock('../nativeAccountNetwork', () => ({ buildNativeAccountEnv: () => ({}) }))
vi.mock('../../catalog/codexCli', () => ({
  buildCodexSpawnEnv: () => ({}),
  buildCodexSpawnInvocation: (command: string, args: string[]) => ({ command, args }),
}))

function client(reply?: CodexRpcFrame) {
  const frames: CodexRpcFrame[] = []
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(),
  })
  child.stdin.on('data', data => {
    const frame = JSON.parse(data.toString()) as CodexRpcFrame
    frames.push(frame)
    if (frame.id === undefined) return
    const response = frame.method === 'initialize' ? { result: {} } : reply
    if (response) queueMicrotask(() => child.stdout.write(JSON.stringify({ id: frame.id, ...response }) + '\n'))
  })
  mocks.locate.mockResolvedValueOnce({ hostExe: 'mock-cli' })
  mocks.spawn.mockReturnValueOnce(child)
  return { frames, child }
}

afterEach(() => { vi.useRealTimers(); vi.resetAllMocks() })

describe('on-demand canvas account labels', () => {
  it('prefers a public nickname, masks email, and falls back without exposing other fields', async () => {
    for (const [displayName, expected] of [['小满', '小满'], ['Painter  Blue', 'Painter Blue'], ['🌙月白', '🌙月白'],
      ['alice@desk.test', 'a***e@d***.test'], ['Bearer hidden', 'a***e@e***.com'],
      ['138 1234 5678', 'a***e@e***.com'], ['<b>nickname</b>', 'a***e@e***.com'],
      ['伪装\u202e账号', 'a***e@e***.com'], ['sk-secretcode', 'a***e@e***.com']]) {
      client({ result: { account: { type: 'chatgpt', displayName, email: 'alice@example.com', organization: 'private' } } })
      expect(await readCanvasAccountLabel('codex')).toBe(expected)
    }
  })

  it('reads a WorkBuddy display name only for the active official client', async () => {
    const entry = { hostExe: 'fixture', installDir: 'test' }
    mocks.workbuddy.mockReturnValueOnce(entry)
    mocks.label.mockReturnValueOnce('画师')
    expect(await readCanvasAccountLabel('workbuddy')).toBe('画师')
    expect(mocks.label).toHaveBeenCalledExactlyOnceWith(entry)
    expect(await readCanvasAccountLabel('workbuddy')).toBeUndefined()
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it.each([['codex', 'chatgpt'], ['trae', 'trae']] as const)('only reads public %s metadata without refreshing or prompting', async (agent, type) => {
    const { frames, child } = client({ result: { account: { type, email: 'person22@business.example.com', id: 'private' } } })
    expect(await readCanvasAccountLabel(agent)).toBe('pe***22@b***.com')
    expect(mocks.locate).toHaveBeenCalledExactlyOnceWith(agent, true)
    expect(mocks.spawn.mock.calls[0][1].join(' ')).not.toMatch(/forced_login|sign-out|logout/)
    expect(frames.map(frame => frame.method)).toEqual(['initialize', 'initialized', 'account/read'])
    expect(frames.at(-1)?.params).toEqual({ refreshToken: false })
    expect(child.kill).toHaveBeenCalledOnce()
  })

  it('masks even short addresses and never reuses a previous label', async () => {
    for (const [email, expected] of [['a@x.io', '***@***.io'], ['abc@company.org', 'a***@c***.org'],
      ['abc+9@desk.test', 'a***9@d***.test'], [null, undefined]]) {
      client({ result: { account: { type: 'chatgpt', email } } })
      expect(await readCanvasAccountLabel('codex')).toBe(expected)
    }
  })

  it('ignores other account types, arbitrary diagnostics, missing fields and malformed addresses', async () => {
    for (const account of [null, { type: 'apiKey', email: 'api@example.com' }, { type: 'trae', email: 'other@example.com' },
      { type: 'chatgpt', name: 'private', accountId: 'private' },
      { type: 'chatgpt', displayName: 'private', accountId: 'private', nickname: 'guest', userId: 'guest' },
      ...[{}, 'Bearer private', 'secret@example.com\nprivate', 'alice@foo@bar.com', 'a@b..com', 'a@b.local/path',
        'a'.repeat(65) + '@example.com', 'alice@\u202etest.com'].map(email => ({ type: 'chatgpt', email }))]) {
      client({ result: { account } })
      expect(await readCanvasAccountLabel('codex')).toBeUndefined()
    }
  })

  it('does not start any client for unsupported providers or a missing binary', async () => {
    for (const agent of NATIVE_CANVAS_AGENTS.filter(agent => agent !== 'codex' && agent !== 'trae')) {
      expect(await readCanvasAccountLabel(agent)).toBeUndefined()
    }
    expect(mocks.locate).not.toHaveBeenCalled()
    mocks.locate.mockResolvedValueOnce(null)
    expect(await readCanvasAccountLabel('codex')).toBeUndefined()
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it('suppresses sensitive errors and closes the metadata process', async () => {
    const { child } = client({ error: { message: 'private@example.com' } })
    expect(await readCanvasAccountLabel('codex')).toBeUndefined()
    expect(child.kill).toHaveBeenCalledOnce()
  })

  it('bounds an unresponsive account read and closes only its own process', async () => {
    vi.useFakeTimers()
    const { child } = client()
    const result = readCanvasAccountLabel('codex')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await result).toBeUndefined()
    expect(child.kill).toHaveBeenCalledOnce()
  })
})
