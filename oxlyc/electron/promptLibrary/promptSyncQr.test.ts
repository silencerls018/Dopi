import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { promptSyncQr } from './promptSyncQr'

const mock = vi.hoisted(() => ({ fetch: vi.fn<typeof globalThis.fetch>(), login: vi.fn() }))
vi.mock('electron', () => ({ net: { fetch: mock.fetch } }))
vi.mock('./promptSyncAccount', () => ({ loginPromptSync: mock.login }))

const origin = 'https://cnb.cool'
const remote = origin + '/test/prompt.git'
const verifyUrl = origin + '/oauth2/device/verify'
const completeUrl = verifyUrl + '?user_code=user-fixture'
const device = {
  device_code: 'device-fixture',
  verification_uri: verifyUrl,
  verification_uri_complete: completeUrl,
  user_code: 'user-fixture',
  expires_in: 600,
  interval: 5,
}
const senderEvents = Object.assign(new EventEmitter(), { id: 1 })
const sender = senderEvents as unknown as WebContents
let id: string
let now: number

function qr(kind: 'start' | 'poll' | 'cancel') {
  return promptSyncQr(sender, { kind, remote, id })
}

function advance(ms: number) {
  now += ms
  vi.setSystemTime(now)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  now = Date.now()
  id = randomUUID()
  mock.fetch.mockReset()
  mock.login.mockReset()
})

afterEach(() => {
  senderEvents.emit('destroyed')
  vi.useRealTimers()
})

it('uses the Electron network session and passes only the browser URL to the renderer', async () => {
  mock.fetch.mockResolvedValueOnce(Response.json(device))
  await expect(qr('start')).resolves.toEqual({ ok: true, state: 'waiting', url: completeUrl, retryInMs: 5000 })
  expect(mock.fetch).toHaveBeenCalledWith(origin + '/oauth2/device/auth', expect.objectContaining({
    method: 'POST',
    body: 'client_id=cnb_cli',
    credentials: 'omit',
    redirect: 'error',
    signal: expect.any(AbortSignal),
  }))
  await expect(qr('poll')).resolves.toEqual({ ok: true, state: 'waiting', retryInMs: 5000 })
  expect(mock.fetch).toHaveBeenCalledTimes(1)

  advance(5000)
  mock.fetch.mockResolvedValueOnce(Response.json({ error: 'authorization_pending' }, { status: 400 }))
  await expect(qr('poll')).resolves.toEqual({ ok: true, state: 'waiting', retryInMs: 5000 })
  expect(mock.fetch).toHaveBeenLastCalledWith(origin + '/oauth2/token', expect.objectContaining({
    body: 'client_id=cnb_cli&grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&device_code=device-fixture',
    credentials: 'omit',
    redirect: 'error',
  }))

  advance(5000)
  mock.fetch.mockResolvedValueOnce(Response.json({ access_token: 'test-access', expires_in: 3600 }))
  await expect(qr('poll')).resolves.toEqual({ ok: true, state: 'complete' })
  expect(mock.login).toHaveBeenCalledWith(remote, 'cnb', 'test-access', expect.any(AbortSignal), now + 3_600_000)
  await expect(qr('poll')).rejects.toThrow('失效')
})

it('builds the QR from the verification address and code when the complete URL is absent', async () => {
  mock.fetch.mockResolvedValueOnce(Response.json({ ...device, verification_uri_complete: undefined, interval: undefined }))
  await expect(qr('start')).resolves.toMatchObject({ url: completeUrl, retryInMs: 5000 })
})

it('backs off on a transient network error and honors CNB slow_down and Retry-After', async () => {
  mock.fetch.mockResolvedValueOnce(Response.json(device))
  await qr('start')
  advance(5000)
  mock.fetch.mockRejectedValueOnce(new Error('socket was reset'))
  await expect(qr('poll')).resolves.toMatchObject({ retryInMs: 10_000 })
  advance(10_000)
  mock.fetch.mockResolvedValueOnce(Response.json({ error: 'slow_down' }, { status: 400 }))
  await expect(qr('poll')).resolves.toMatchObject({ retryInMs: 10_000 })
  advance(10_000)
  mock.fetch.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '25' } }))
  await expect(qr('poll')).resolves.toMatchObject({ retryInMs: 25_000 })
  expect(mock.login).not.toHaveBeenCalled()
})

it('retries a transient failure while starting and omits upstream bodies from errors', async () => {
  mock.fetch.mockRejectedValueOnce(new Error('socket was reset'))
  mock.fetch.mockResolvedValueOnce(Response.json(device))
  await expect(qr('start')).resolves.toMatchObject({ url: completeUrl })
  await qr('cancel')
  mock.fetch.mockResolvedValueOnce(new Response('upstream private details', { status: 403 }))
  await expect(qr('start')).rejects.toThrow(/^CNB 授权服务返回了无法识别的响应（HTTP 403）。/)
  expect(mock.fetch).toHaveBeenCalledTimes(3)
})

it('cancels in-flight polling and permits starting another session', async () => {
  mock.fetch.mockResolvedValueOnce(Response.json(device))
  await qr('start')
  advance(5000)
  mock.fetch.mockImplementationOnce((_url, options) => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(options.signal!.reason), { once: true })
  }))
  const pending = expect(qr('poll')).rejects.toMatchObject({ name: 'AbortError' })
  await expect(qr('cancel')).resolves.toEqual({ ok: true, state: 'cancelled' })
  await pending
  await expect(qr('poll')).rejects.toThrow('失效')
  mock.fetch.mockResolvedValueOnce(Response.json(device))
  await expect(qr('start')).resolves.toMatchObject({ url: completeUrl })
  expect(mock.login).not.toHaveBeenCalled()
})

it('rejects off-site authorization links and cleans up to allow retry', async () => {
  mock.fetch.mockResolvedValueOnce(Response.json({ ...device, verification_uri_complete: 'https://cnb.cool.example/oauth2/device/verify?user_code=x' }))
  await expect(qr('start')).rejects.toThrow('链接')
  mock.fetch.mockResolvedValueOnce(Response.json(device))
  await expect(qr('start')).resolves.toMatchObject({ url: completeUrl })
})

it('uses the QR expiration provided by CNB', async () => {
  mock.fetch.mockResolvedValueOnce(Response.json({ ...device, expires_in: 8 }))
  await qr('start')
  advance(8000)
  await expect(qr('poll')).rejects.toThrow('已过期')
  expect(mock.fetch).toHaveBeenCalledTimes(1)
})
