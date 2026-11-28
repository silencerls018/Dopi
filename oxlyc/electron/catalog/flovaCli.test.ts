import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ root: '', process: vi.fn(), login: vi.fn() }))
vi.mock('../settings/settingsRoot', () => ({ getSettingsRoot: () => mocks.root }))
vi.mock('./mediaCliProcess', async original => ({ ...await original<typeof import('./mediaCliProcess')>(), runMediaProcess: mocks.process }))
vi.mock('./flovaBrowserLogin', () => ({ runFlovaBrowserLogin: mocks.login }))
import { runFlova } from './flovaCli'

beforeEach(() => {
  vi.clearAllMocks(); mocks.root = fs.mkdtempSync(path.join(os.tmpdir(), 'flova-cli-route-'))
  const directory = path.join(mocks.root, 'creative-media/flova'); fs.mkdirSync(directory, { recursive: true })
  const binary = path.join(directory, 'flova'); fs.writeFileSync(binary, '')
  fs.writeFileSync(path.join(directory, 'installation.json'), JSON.stringify({ binary, version: '0.0.15' }))
  mocks.process.mockResolvedValue({ code: 0, stdout: '{"code":0,"data":{"token_stored":true}}', stderr: '' })
  mocks.login.mockResolvedValue({ token_stored: true })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(mocks.root, { recursive: true, force: true }) })

it('routes the settings login command through a terminal with isolated credentials', async () => {
  vi.stubEnv('FLOVA_API_TOKEN', 'must-not-be-inherited')
  vi.stubEnv('FLOVA_API_BASE', 'https://other.example')
  await expect(runFlova(['auth', 'login'], { timeoutMs: 610_000 })).resolves.toEqual({ token_stored: true })
  expect(mocks.process).not.toHaveBeenCalled()
  const options = mocks.login.mock.calls[0][1]
  expect(options.timeoutMs).toBe(610_000)
  expect(options.env.FLOVA_API_TOKEN).toBeUndefined(); expect(options.env.FLOVA_API_BASE).toBeUndefined()
  expect(options.env.FLOVA_CONFIG_DIR).toBe(path.join(mocks.root, 'creative-media/flova/config'))
})

it('keeps status and all non-login commands on the existing pipe transport', async () => {
  await expect(runFlova(['auth', 'status'])).resolves.toEqual({ token_stored: true })
  expect(mocks.process).toHaveBeenCalledOnce(); expect(mocks.login).not.toHaveBeenCalled()
})

const networkFailure = { code: 1, stdout: JSON.stringify({ code: 1, message: 'net/http: TLS handshake timeout', data: { trace_id: 'fixture-trace' } }), stderr: '' }
it.each([['project', 'list'], ['project', 'info', 'project-a'], ['model', 'list'], ['model', 'describe', 'model-a'], ['account', 'user']])('retries the transient read %s %s once within the original timeout budget', async (...args) => {
  mocks.process.mockResolvedValueOnce(networkFailure)
  await expect(runFlova(args, { timeoutMs: 2000 })).resolves.toEqual({ token_stored: true })
  expect(mocks.process).toHaveBeenCalledTimes(2)
  expect(mocks.process.mock.calls[1][2].timeoutMs).toBeLessThan(mocks.process.mock.calls[0][2].timeoutMs)
})
it('stops after one read retry, reports TLS clearly, and retains structured error data', async () => {
  mocks.process.mockResolvedValue(networkFailure)
  await expect(runFlova(['project', 'list'])).rejects.toMatchObject({ message: expect.stringContaining('TLS 握手超时'), data: { trace_id: 'fixture-trace' } })
  expect(mocks.process).toHaveBeenCalledTimes(2)
})
it('does not restart the timeout budget when no retry time remains', async () => {
  mocks.process.mockResolvedValue(networkFailure)
  await expect(runFlova(['project', 'list'], { timeoutMs: 200 })).rejects.toThrow('TLS 握手超时')
  expect(mocks.process).toHaveBeenCalledOnce()
  expect(mocks.process.mock.calls[0][2].timeoutMs).toBeLessThanOrEqual(200)
})
it.each([['project', 'create'], ['conversation', 'create'], ['run', 'project-a', '--content', 'fixture'], ['auth', 'logout']])('never retries a failed write %s %s', async (...args) => {
  mocks.process.mockResolvedValue(networkFailure)
  await expect(runFlova(args)).rejects.toThrow('TLS handshake timeout')
  expect(mocks.process).toHaveBeenCalledOnce()
})
it('does not retry browser authorization after a transport failure', async () => {
  mocks.login.mockRejectedValueOnce(new Error('TLS handshake timeout'))
  await expect(runFlova(['auth', 'login'])).rejects.toThrow('TLS handshake timeout')
  expect(mocks.login).toHaveBeenCalledOnce(); expect(mocks.process).not.toHaveBeenCalled()
})
it.each(['401 unauthorized', '403 forbidden', 'x509: certificate signed by unknown authority', 'unknown flag: --invalid'])('does not retry a permanent read failure: %s', async message => {
  mocks.process.mockResolvedValue({ code: 1, stdout: JSON.stringify({ code: 1, message }), stderr: '' })
  await expect(runFlova(['project', 'list'])).rejects.toThrow(message)
  expect(mocks.process).toHaveBeenCalledOnce()
})
it('retries a connection reset reported by the process transport on reads', async () => {
  mocks.process.mockRejectedValueOnce(new Error('ECONNRESET'))
  await expect(runFlova(['project', 'info', 'project-a'])).resolves.toEqual({ token_stored: true })
  expect(mocks.process).toHaveBeenCalledTimes(2)
})
