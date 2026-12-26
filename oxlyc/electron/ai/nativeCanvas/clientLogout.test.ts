import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setUiTextLocale } from '../../i18n/uiText'
import type { CanvasLogoutClient } from '../../shared/canvasClientSetup'
import { canLogoutCanvasClient, logoutCanvasClient } from './clientLogout'

const fake = vi.hoisted(() => ({
  exec: vi.fn(), setup: vi.fn(), codex: vi.fn(), workbuddy: vi.fn(), sdk: vi.fn(), qoder: vi.fn(),
}))
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), execFile: fake.exec }))
vi.mock('./clientSetup', () => ({ resolveCanvasSetupEntry: fake.setup }))
vi.mock('../codexAgent/service', () => ({ discoverCodexAgentEntry: fake.codex }))
vi.mock('../workbuddyAgent/service', () => ({ discoverConfiguredWorkBuddyEntry: fake.workbuddy }))
vi.mock('../workbuddyAgent/officialSdk', () => ({ logoutOfficialCodeBuddy: fake.sdk }))
vi.mock('../qoderAgent/service', () => ({ discoverConfiguredQoderEntry: fake.qoder }))
vi.mock('../antigravityAgent/workerLaunch', () => ({ antigravityProbeEnv: () => ({ AGY_CLI_DISABLE_AUTO_UPDATE: 'true' }) }))
vi.mock('../nativeAccountNetwork', () => ({ buildNativeAccountEnv: (client: string, env = {}) => ({ ...env, client }) }))

function reply(stdout = '', stderr = '', error: Error | null = null) {
  fake.exec.mockImplementationOnce((_exe, _args, _options, done) => {
    done(error, stdout, stderr)
    return { stdin: { end: vi.fn() } }
  })
}
const args = () => fake.exec.mock.calls.map(call => call[1])

beforeEach(() => {
  vi.resetAllMocks()
  fake.setup.mockResolvedValue({ hostExe: '/official/client' })
})
afterEach(() => { setUiTextLocale('zh-CN'); vi.unstubAllEnvs() })

describe('official canvas sign-out', () => {
  it('only launches the selected Codex CLI after explicit confirmation', async () => {
    fake.codex.mockResolvedValue({ hostExe: '/selected/codex' })
    expect(await canLogoutCanvasClient('codex')).toBe(true)
    expect(fake.exec).not.toHaveBeenCalled()
    reply('sensitive output')
    expect(await logoutCanvasClient('codex')).toEqual({ ok: true })
    expect(fake.exec).toHaveBeenCalledWith('/selected/codex', ['logout'],
      expect.objectContaining({ windowsHide: true, env: expect.objectContaining({ client: 'codex' }) }), expect.any(Function))
  })

  it.runIf(process.platform === 'win32')('quotes Codex batch shims and refuses expansion characters', async () => {
    fake.codex.mockResolvedValue({ hostExe: 'C:\\My apps\\codex.cmd' })
    reply()
    expect(await logoutCanvasClient('codex')).toEqual({ ok: true })
    expect(fake.exec).toHaveBeenCalledWith('cmd.exe', ['/d', '/s', '/c', '""C:\\My apps\\codex.cmd" "logout""'],
      expect.objectContaining({ windowsVerbatimArguments: true }), expect.any(Function))
    fake.codex.mockResolvedValue({ hostExe: 'C:\\%name%\\codex.cmd' })
    expect(await canLogoutCanvasClient('codex')).toBe(false)
    expect((await logoutCanvasClient('codex')).ok).toBe(false)
    expect(fake.exec).toHaveBeenCalledOnce()
  })

  it('uses only the configured WorkBuddy SDK and never surfaces its raw errors', async () => {
    const entry = { hostExe: '/node', runtimeScript: '/official/workbuddy' }
    fake.workbuddy.mockReturnValue(entry)
    expect(await canLogoutCanvasClient('workbuddy')).toBe(true)
    expect(fake.sdk).not.toHaveBeenCalled()
    fake.sdk.mockRejectedValueOnce(new Error('private SDK credentials'))
    const result = await logoutCanvasClient('workbuddy')
    expect(result.ok).toBe(false)
    expect(result.error).not.toContain('private')
    expect(fake.sdk).toHaveBeenCalledWith(entry)
    expect(fake.exec).not.toHaveBeenCalled()
  })

  it('uses the MiniMax script host and rechecks help if the installation changes after discovery', async () => {
    const runtimeScript = '/official cli/bin/cli.js'
    fake.setup.mockResolvedValue({ hostExe: '/official/node', runtimeScript })
    reply('\u001b[1mCommands:\u001b[0m\n  logout [options]    Sign out')
    expect(await canLogoutCanvasClient('minimax')).toBe(true)
    reply('Commands:\n  login  Sign in\nExamples:\n  logout')
    expect((await logoutCanvasClient('minimax')).ok).toBe(false)
    expect(args()).toEqual([[runtimeScript, '--help'], [runtimeScript, '--help']])
    reply('Commands:\n  logout [options]  Sign out')
    reply()
    expect(await logoutCanvasClient('minimax')).toEqual({ ok: true })
    expect(fake.exec.mock.calls.at(-1)?.slice(0, 2)).toEqual(['/official/node', [runtimeScript, 'logout']])
  })

  it.each(['  /logout', '  logout-all', '  login  Sign in or logout', '  login\n          logout now',
    '  login\nOptions:\n  logout', '  login\nExamples:\n  logout'])('rejects ambiguous agy help %j', async line => {
    reply('Commands:\n' + line)
    expect((await logoutCanvasClient('gemini')).ok).toBe(false)
    expect(args()).toEqual([['--help']])
    expect(fake.exec.mock.calls[0][2].env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe('true')
  })

  it('keeps Qoder interactive /logout out of model inputs and uses its Electron script host', async () => {
    fake.qoder.mockReturnValue({ hostExe: 'Qoder.exe', runtimeScript: 'worker.js', installDir: '/fixture' })
    reply('Commands:\n  /logout  Exit')
    expect((await logoutCanvasClient('qoder')).error).toContain('/logout')
    expect(args()).toEqual([['worker.js', '--help']])
    expect(fake.exec.mock.calls[0][2].env.ELECTRON_RUN_AS_NODE).toBe('1')
  })

  it('supports Doubao CLI auth logout only when each command is listed', async () => {
    reply('可用命令：\n  auth   账号')
    reply('子命令：\n  login   登录')
    expect(await canLogoutCanvasClient('doubaocli')).toBe(false)
    reply('Available Commands:\n  auth   Account')
    reply('Commands:\n  logout  Sign out')
    reply()
    expect(await logoutCanvasClient('doubaocli')).toEqual({ ok: true })
    expect(args()).toEqual([['--help'], ['auth', '--help'], ['--help'], ['auth', '--help'], ['auth', 'logout']])
  })

  it('does not mistake unrelated stderr for a continuation of the command list', async () => {
    reply('Commands:\n  login', '  logout failed')
    expect(await canLogoutCanvasClient('trae')).toBe(false)
    expect(args()).toEqual([['--help']])
  })

  it('accepts help on stderr but handles nonzero exit without leaking the account', async () => {
    setUiTextLocale('en')
    reply('', 'Commands:\n  logout  Sign out')
    reply('', 'private trace', new Error('private account'))
    const result = await logoutCanvasClient('trae')
    expect(args()).toEqual([['--help'], ['logout']])
    expect(result.ok).toBe(false)
    expect(result.error).toContain('Could not confirm')
    expect(result.error).not.toContain('private')
  })

  it('does not install a missing CLI, query a desktop app or proceed after a failed probe', async () => {
    fake.setup.mockResolvedValueOnce(null)
    expect(await canLogoutCanvasClient('trae')).toBe(false)
    expect((await logoutCanvasClient('doubao' as CanvasLogoutClient)).ok).toBe(false)
    expect(fake.setup).toHaveBeenCalledOnce()
    reply('Commands:\n  logout', '', new Error('timeout'))
    expect((await logoutCanvasClient('trae')).ok).toBe(false)
    expect(args()).toEqual([['--help']])
  })
})
