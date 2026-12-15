import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { catalogDramaApiId } from '../shared/dramaExecution'
import { listDramaExecutionApis, runPrivateDramaApi } from './executionApis'

const state = vi.hoisted(() => ({
  role: { customApiBaseUrl: 'https://role.example/v1', customApiKey: 'role-secret', customApiModel: 'shared',
    customApiType: 'openai-compatible', apiMode: 'custom' },
  music: { analysisApiMode: 'custom', analysisModel: 'music-llm', analysisApiType: 'openai-compatible', analysisBaseUrl: 'https://music.example/v1' },
  model: vi.fn((_input: import('../ai/buildAiSdkModel').BuildAiSdkModelInput) => ({})),
  generate: vi.fn(async (_input: Parameters<typeof import('ai').generateText>[0]) => ({ text: 'draft' })),
}))
vi.mock('ai', () => ({ generateText: state.generate }))
vi.mock('../ai/buildAiSdkModel', () => ({ buildAiSdkModel: state.model }))
vi.mock('../roles/roleProfileStore', () => ({
  readProjectRoleProfiles: () => [{ id: 'gaffer', name: '灯光师' }],
  readRoleApiSettings: () => state.role,
}))
vi.mock('../catalog/catalogStore', () => ({
  readCatalog: () => ({ models: [{ kind: 'text', vendorKey: 'a', modelKey: 'shared', enabled: true },
    { kind: 'text', vendorKey: 'b', modelKey: 'shared', enabled: true },
    { kind: 'text', vendorKey: 'codex-agent', modelKey: 'codex-agent', enabled: true }],
    vendors: ['a','b','c'].map(key => ({ key, name: key, enabled: true, baseUrlHint: 'https://catalog.example/v1' })),
    apiKeysByVendor: { a: { enc:'plain', apiKey:'catalog-secret' }, c: { enc:'plain', apiKey:'catalog-secret' },
      'codex-agent': { enc:'plain', apiKey:'bridge-secret' } } }),
}))
vi.mock('../music/musicSettings', () => ({ readMusicSettings: () => state.music, hasMusicAnalysisCredential: () => false,
  musicCredentials: () => ({ apiKey: state.music.analysisBaseUrl ? 'music-secret' : '', endpoint: state.music.analysisBaseUrl + '/chat/completions' }) }))
vi.mock('../settings/nativeTextCompatibility', () => ({ isNativeTextBridgeEnabled: () => false }))
vi.mock('../bots/projectBotHome', () => ({ projectBotHome: ({ dir }: { dir: string }) => path.join(dir, '.oxlyc', 'hermes-bots-native') }))
vi.mock('../bots/botModelConfig', () => ({ BOT_SELECTION_FILE: '.oxlyc-bot-model-selection.json' }))
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-api-'))
  state.role.customApiBaseUrl = 'https://role.example/v1'
  state.model.mockClear()
  state.generate.mockClear()
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it('lists distinct same-name models, incomplete connections and project-only API sources without exposed secrets', async () => {
  const rows = await listDramaExecutionApis('P', root)
  expect(rows).toContainEqual(expect.objectContaining({ id: catalogDramaApiId('a','shared'), available:true }))
  expect(rows.some(row => row.id === catalogDramaApiId('b','shared'))).toBe(false)
  expect(rows).toContainEqual(expect.objectContaining({ id: catalogDramaApiId('c',''), available:false, reason:'待选择文本模型' }))
  expect(rows).toContainEqual(expect.objectContaining({ id: catalogDramaApiId('codex-agent','codex-agent'), available:false, reason:'账号文本兼容模式已关闭' }))
  expect(rows.filter(row => row.source !== 'catalog').map(row => row.source)).toEqual(['role', 'music'])
  expect(JSON.stringify(rows)).not.toMatch(/secret|https?:\/\//)
})

it('calls the selected private connection without tools and rejects a changed endpoint without fallback', async () => {
  const role = (await listDramaExecutionApis('P', root)).find(row => row.source === 'role')!
  const signal = new AbortController().signal
  await expect(runPrivateDramaApi('P', root, role.id, 'prompt', undefined, signal)).resolves.toBe('draft')
  expect(state.model).toHaveBeenCalledWith({ modelId:'shared', apiKey:'role-secret', baseURL:'https://role.example/v1', kind:'openai-compatible' })
  expect(state.generate).toHaveBeenCalledWith({ model:{}, abortSignal:signal, maxRetries:0, messages:[{ role:'user', content:[{ type:'text', text:'prompt' }] }] })
  state.role.customApiBaseUrl = 'https://changed.example/v1'
  await expect(runPrivateDramaApi('P', root, role.id, 'prompt', undefined, signal)).rejects.toThrow(/连接或模型已变更/)
  expect(state.generate).toHaveBeenCalledTimes(1)
})

it('keeps the HTTP status without exposing private SDK request details in the cause', async () => {
  const role = (await listDramaExecutionApis('P', root)).find(row => row.source === 'role')!
  state.generate.mockRejectedValueOnce({ statusCode: 401, requestBody: 'private prompt', apiKey: 'role-secret' })
  const failed = runPrivateDramaApi('P', root, role.id, 'prompt', undefined, new AbortController().signal)
  await expect(failed).rejects.toThrow(/拒绝认证/)
  await expect(failed).rejects.toHaveProperty('cause', { statusCode: 401 })
})

it('isolates explicit BOT providers and excludes cloud slots without their own bound credentials', async () => {
  const folder = path.join(root, '.oxlyc', 'hermes-bots-native', 'profiles', 'writer')
  fs.mkdirSync(folder, { recursive:true })
  fs.writeFileSync(path.join(folder,'config.yaml'), JSON.stringify({ providers:{
    company: { base_url:'https://relay.example/v1', default_model:'shared', api_key:'bot-secret' },
    gateway: { base_url:'https://other.example/v1', default_model:'private-model', key_env:'OFFICIAL_API_KEY' },
    untouched: { base_url:'https://preset.example/v1', default_model:'preset', key_env:'PRESET_API_KEY' },
  } }))
  fs.writeFileSync(path.join(folder,'.oxlyc-bot-model-selection.json'), JSON.stringify({ source:'hermes', provider:'custom:gateway', model:'private-model' }))
  fs.writeFileSync(path.join(folder,'.env'),'OFFICIAL_API_KEY=another-secret\nOFFICIAL_BASE_URL=https://official.example/v1')
  const rows = (await listDramaExecutionApis('P', root)).filter(row => row.source === 'bot')
  expect(rows).toHaveLength(1)
  expect(JSON.stringify(rows)).not.toMatch(/secret|https?:\/\//)
  await expect(runPrivateDramaApi('P', root, rows[0].id, 'prompt', undefined, new AbortController().signal)).resolves.toBe('draft')
  expect(state.model).toHaveBeenCalledWith(expect.objectContaining({ apiKey:'bot-secret', modelId:'shared' }))
})

it('hides blank role and music API slots, including roles which only have a custom mode', async () => {
  const role = { ...state.role }, music = { ...state.music }
  try {
    Object.assign(state.role, { customApiBaseUrl:' ', customApiKey:'', customApiModel:'' })
    Object.assign(state.music, { analysisBaseUrl:'', analysisModel:'' })
    expect((await listDramaExecutionApis('P', root)).every(row => row.source === 'catalog')).toBe(true)
    state.role.customApiModel = 'my-model'
    expect((await listDramaExecutionApis('P', root)).some(row => row.source === 'role')).toBe(false)
  } finally {
    Object.assign(state.role, role)
    Object.assign(state.music, music)
  }
})

it('posts the prompt to the selected local API with that connection’s credentials and reads its JSON draft', async () => {
  const { buildAiSdkModel } = await vi.importActual<typeof import('../ai/buildAiSdkModel')>('../ai/buildAiSdkModel')
  const { generateText } = await vi.importActual<typeof import('ai')>('ai')
  const requests: Array<{ path?: string; auth?: string; body: { model: string; messages: unknown } }> = []
  const draft = '{"meta":{"title":"本地校核"}}'
  const server = createServer(async (req, res) => {
    const parts: Buffer[] = []
    for await (const value of req) parts.push(Buffer.from(value))
    requests.push({ path:req.url, auth:req.headers.authorization, body:JSON.parse(Buffer.concat(parts).toString()) })
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ id: 'unit', object: 'chat.completion', created: 7, model: 'shared',
      choices: [{ index: 0, message: { role: 'assistant', content: draft }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 } }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const host = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    state.role.customApiBaseUrl = host + '/role/v1'
    state.music.analysisBaseUrl = host + '/music/v1'
    state.music.analysisModel = 'shared'
    const choices = await listDramaExecutionApis('P', root)
    for (const source of ['role', 'music']) {
      state.model.mockImplementationOnce(buildAiSdkModel)
      state.generate.mockImplementationOnce(generateText)
      const choice = choices.find(row => row.source === source)!
      await expect(runPrivateDramaApi('P', root, choice.id, '按剧本拆解', [], new AbortController().signal)).resolves.toBe(draft)
    }
    const body = expect.objectContaining({ model:'shared', messages:[{ role:'user', content:'按剧本拆解' }] })
    expect(requests).toEqual([{ path:'/role/v1/chat/completions', auth:'Bearer role-secret', body },
      { path:'/music/v1/chat/completions', auth:'Bearer music-secret', body }])
  } finally {
    state.music.analysisBaseUrl = 'https://music.example/v1'
    state.music.analysisModel = 'music-llm'
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
