import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { AudioTaskInput } from '../audioTaskRunner'

vi.mock('electron', async () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  safeStorage: (await import('../testSupport/testSafeStorage')).testSafeStorage,
}))
vi.mock('../assets/localFileImport', () => ({
  importLocalFile: vi.fn(async (input) => ({ id: input.fileName, data: { url: 'oxlyc-local://asset/p/result.mp3' } })),
}))
vi.mock('./elevenCliRuntime', () => ({
  elevenCliIdentity: vi.fn(), elevenCliInstalled: () => true, ensureElevenCli: vi.fn(), elevenCliLogin: vi.fn(), elevenCliCancelLogin: vi.fn(),
}))
vi.mock('./elevenCliTransport', () => ({ elevenCliFetch: vi.fn() }))

import { ensureElevenCli, elevenCliIdentity, elevenCliLogin, elevenCliCancelLogin } from './elevenCliRuntime'
import { elevenCliFetch } from './elevenCliTransport'
import { handleElevenConnection as connect } from './elevenConnection'
import { readCatalog, upsertModelCatalogVendorApiKey, upsertModelCatalogVendor, mutateCatalog, clearModelCatalogVendorApiKey } from './catalogStore'
import { syncMusicCredentialToCatalog, elevenLabsCredential } from './elevenLabsCatalog'
import { createElevenLabsVoice, refreshElevenLabsModels } from './elevenLabsRemote'
import { findExecutableModel } from './executableModel'
import { isCatalogVendorConnected } from '../shared/catalogVendorConnection'
import { musicGenerationAccess } from '../music/musicGenerationAccess'
import { musicCatalogSettingsView, saveMusicAndSyncCatalog } from '../music/musicCatalogBridge'
import { readMusicSettings } from '../music/musicSettings'
import { runElevenLabsAudioTask } from '../elevenLabsAudioTask'
import { elevenRequest } from './elevenAccess'
import { assertAdapterExecutionReady } from './adapterReadiness'

const identity = { id: 'private-identity', label: 'a***@example.com' }
const cliIdentity = vi.mocked(elevenCliIdentity)
const login = vi.mocked(elevenCliLogin)
const api = vi.fn<typeof fetch>()
const sent = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const current = () => findExecutableModel('elevenlabs', 'music_v2', 'audio')
const voices = () => JSON.stringify(readCatalog().models)
const reply = (url: string, channel: string) => {
  if (url.endsWith('/v1/models')) return Response.json([{ model_id: 'eleven_v4', can_do_text_to_speech: true }])
  if (url.includes('/v2/voices')) return Response.json({ voices: [{ voice_id: channel + '-voice', name: 'Voice', category: 'cloned' }] })
  if (url.endsWith('/voices/add')) return Response.json({ voice_id: 'new-voice' })
  if (url.includes('/music?') || url.includes('/text-to-speech/'))
    return new Response(new Uint8Array([73, 68, 51, 4, 0]), { headers: { 'content-type': 'audio/mpeg' } })
  return Response.json({})
}

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-eleven-connection-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', root)
  vi.clearAllMocks()
  cliIdentity.mockResolvedValue(identity)
  login.mockResolvedValue(undefined)
  vi.stubGlobal('fetch', api.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/openapi.json')) expect(init?.headers).toEqual({})
    return reply(String(url), 'api')
  }))
  sent.mockImplementation(async url => reply(url, 'cli'))
  vi.mocked(elevenCliFetch).mockImplementation(async (url, init = {}, verify) => {
    expect(verify).toBeTypeOf('function')
    await verify?.()
    return sent(url, init)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('ElevenLabs account selection', () => {
  it('preserves the existing API and key on login, isolates voice caches, and routes both desktop processes together', async () => {
    await saveMusicAndSyncCatalog({ ...readMusicSettings(), elevenLabsApiKey: 'existing-secret' })
    expect(voices()).toContain('api-voice')
    expect(await connect('login')).toMatchObject({ mode: 'api', connected: true, hasApiKey: true })
    expect(current().apiKey).toBe('existing-secret')
    expect(sent).not.toHaveBeenCalled()
    expect(await connect('cli')).toMatchObject({ mode: 'cli', connected: true, hasApiKey: true })
    expect(voices()).toContain('cli-voice')
    expect(voices()).not.toContain('api-voice')
    expect(current().apiKey).toBe('')
    expect(musicCatalogSettingsView()).toMatchObject({ catalogConnected: true, musicConnection: 'cli' })
    const session = await connect('status')
    expect(JSON.stringify(session)).not.toMatch(/existing-secret|private-identity|fingerprint/)
    expect(fs.readFileSync(path.join(root, 'model-catalog.json'), 'utf8')).not.toMatch(/existing-secret|private-identity|elevenCli/)
    api.mockClear()
    const music = musicGenerationAccess()
    if (!('compose' in music)) throw new Error('Expected shared account music')
    await music.compose('{}', new AbortController().signal)
    expect(sent).toHaveBeenCalledWith(expect.stringContaining('/v1/music?'), expect.objectContaining({ method: 'POST' }))
    expect(JSON.stringify(sent.mock.calls)).not.toMatch(/existing-secret|xi-api-key/)
    expect(api).not.toHaveBeenCalled()
    await saveMusicAndSyncCatalog({ ...readMusicSettings(), elevenLabsApiKey: 'replacement-secret' })
    expect(await connect('status')).toMatchObject({ mode: 'cli', hasApiKey: true })
    expect(voices()).toContain('cli-voice')
    expect(await connect('api')).toMatchObject({ mode: 'api', connected: true })
    expect(current().apiKey).toBe('replacement-secret')
    expect(voices()).toContain('api-voice')
    expect(voices()).not.toContain('cli-voice')
    await expect(music.compose('{}', new AbortController().signal)).rejects.toThrow('接入已更改')
    const keyMusic = musicGenerationAccess()
    if (!('compose' in keyMusic)) throw new Error('Expected shared account music')
    await keyMusic.compose('{}', new AbortController().signal)
    expect(api).toHaveBeenLastCalledWith(expect.stringContaining('/v1/music?'), expect.objectContaining({
      headers: expect.objectContaining({ 'xi-api-key': 'replacement-secret' }),
    }))
  })

  it('retains both original API billing sources when legacy music and canvas keys differ', async () => {
    await saveMusicAndSyncCatalog({ ...readMusicSettings(), elevenLabsApiKey: 'music-only' })
    await upsertModelCatalogVendorApiKey('elevenlabs', { apiKey: 'canvas-only', enabled: true })
    await connect('login')
    const checkKeys = async () => {
      expect(current().apiKey).toBe('canvas-only')
      const workbench = musicGenerationAccess()
      if (!('compose' in workbench)) throw new Error('Expected music API')
      await workbench.compose('{}', new AbortController().signal)
      expect(api).toHaveBeenLastCalledWith(expect.stringContaining('/v1/music?'), expect.objectContaining({
        headers: expect.objectContaining({ 'xi-api-key': 'music-only' }),
      }))
    }
    await checkKeys()
    await connect('cli')
    expect(current().apiKey).toBe('')
    await connect('api')
    await checkKeys()
  })

  it('binds a fresh CLI installation, runs TTS and voice cloning, and restricts custom mappings', async () => {
    expect(await connect('status')).toMatchObject({ mode: 'api', connected: false, enabled: true })
    expect(cliIdentity).not.toHaveBeenCalled()
    cliIdentity.mockResolvedValueOnce(null)
    expect(await connect('login')).toMatchObject({ mode: 'cli', connected: true, hasApiKey: false })
    expect(login).toHaveBeenCalledOnce()
    const model = readCatalog().models.find(m => m.modelKey === 'eleven_v4')!
    mutateCatalog(tx => { tx.upsertModel({ ...model, enabled: true }) })
    const task = findExecutableModel('elevenlabs', 'eleven_v4', 'audio')
    const mapping = readCatalog().mappings.find(m => m.modelKey === 'eleven_v4')!
    expect(isCatalogVendorConnected(task.vendor)).toBe(true)
    expect(() => assertAdapterExecutionReady(task.model, mapping, 'custom', task.vendor)).toThrow('官方音频')
    expect(() => assertAdapterExecutionReady(task.model, mapping, '', task.vendor)).not.toThrow()
    await runElevenLabsAudioTask({ ...task, mapping, projectId: 'p', taskId: 't', nodeId: 'n', kind: 'text_to_audio',
      request: { kind: 'text_to_audio', prompt: 'hello', extras: { voice_id: 'cli-voice',
        archetype: { id: 'elevenlabs-eleven_v4', modeId: 'speech' } } } } as AudioTaskInput)
    expect(sent).toHaveBeenCalledWith(expect.stringContaining('/v1/text-to-speech/cli-voice'), expect.objectContaining({ method: 'POST' }))
    const clone = await createElevenLabsVoice({ name: 'Test', samples: [{ name: 'input.wav', type: 'audio/wav', bytes: new ArrayBuffer(8) }] })
    expect(clone.voiceId).toBe('new-voice')
    expect(sent.mock.calls.filter(([url]) => url === '/v1/voices/add')).toHaveLength(1)
    expect(api.mock.calls.every(([url]) => String(url).endsWith('/openapi.json'))).toBe(true)
    await expect(connect('api')).rejects.toThrow('API Key')
  })

  it('never retries a failed CLI request using a configured API key, even on expiry or an external workspace change', async () => {
    await connect('login')
    await upsertModelCatalogVendorApiKey('elevenlabs', { apiKey: 'api-secret', enabled: true })
    api.mockClear()
    sent.mockClear().mockRejectedValueOnce(new Error('timed out'))
    const post = () => elevenRequest(elevenLabsCredential(), '/v1/music', { method: 'POST', body: '{}' })
    await expect(post()).rejects.toThrow('timed out')
    expect(sent).toHaveBeenCalledOnce()
    cliIdentity.mockResolvedValueOnce(null)
    await expect(post()).rejects.toThrow('失效')
    cliIdentity.mockResolvedValue({ ...identity, id: 'other-workspace' })
    await expect(post()).rejects.toThrow('账号已变更')
    expect(sent).toHaveBeenCalledOnce()
    expect(await connect('refresh')).toMatchObject({ connected: false, mode: 'cli', hasApiKey: true })
    expect(isCatalogVendorConnected(readCatalog().vendors[0])).toBe(false)
    expect(current).toThrow('重新登录')
    expect(musicGenerationAccess).toThrow('登录')
    expect(api).not.toHaveBeenCalled()
    await connect('api')
    expect(current().apiKey).toBe('api-secret')
  })

  it('keeps the disconnected mode until manual selection, without reviving a disabled or removed key', async () => {
    await connect('login')
    await upsertModelCatalogVendorApiKey('elevenlabs', { apiKey: 'api-secret', enabled: false })
    expect(current().apiKey).toBe('')
    await connect('disconnect')
    expect(current).toThrow('重新登录')
    await expect(connect('api')).rejects.toThrow('API Key')
    clearModelCatalogVendorApiKey('elevenlabs')
    expect(await connect('status')).toMatchObject({ mode: 'cli', connected: false, hasApiKey: false })
    expect((await refreshElevenLabsModels()).ok).toBe(false)
  })

  it('ignores a late browser result after cancellation, guards pending work, and rejects arbitrary IPC', async () => {
    await expect(connect('auth logout')).rejects.toThrow('不支持')
    cliIdentity.mockResolvedValueOnce(null)
    let release!: () => void
    login.mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    const linking = connect('login')
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce())
    await connect('cancel')
    expect(elevenCliCancelLogin).toHaveBeenCalledOnce()
    release()
    expect(await linking).toMatchObject({ connected: false, mode: 'api' })
    await connect('login')
    sent.mockImplementationOnce(() => new Promise<Response>(resolve => { release = () => resolve(Response.json({})) }))
    const task = elevenRequest(elevenLabsCredential(), '/v1/music', { method: 'POST', body: '{}' })
    await vi.waitFor(() => expect(sent).toHaveBeenCalledWith('/v1/music', expect.anything()))
    await expect(connect('disconnect')).rejects.toThrow('正在执行')
    release()
    await task
    await connect('disconnect')
  })

  it('cancels during setup without waiting for a slow download or opening a browser later', async () => {
    let release!: () => void
    vi.mocked(ensureElevenCli).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
    const opening = connect('login')
    await vi.waitFor(() => expect(ensureElevenCli).toHaveBeenCalledOnce())
    await connect('cancel')
    expect(await opening).toMatchObject({ connected: false })
    release()
    expect(login).not.toHaveBeenCalled()
    expect(cliIdentity).not.toHaveBeenCalled()
    expect(await connect('login')).toMatchObject({ connected: true })
  })

  it('rejects a custom endpoint before authentication', async () => {
    await syncMusicCredentialToCatalog()
    upsertModelCatalogVendor({ key: 'elevenlabs', baseUrlHint: 'https://example.invalid' })
    await expect(connect('login')).rejects.toThrow('官方地址')
    expect(cliIdentity).not.toHaveBeenCalled()
  })
})
