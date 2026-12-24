import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse } from 'yaml'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ensureCanvasAssistantProfile } from './canvasAssistantProfile'
import { canvasProfileName, CANVAS_TOOL_PROTOCOL_PLUGIN } from './canvasAssistantConfig'
import { BOT_SELECTION_FILE, syncSavedBotModel } from '../../bots/botModelConfig'
import { type CatalogState } from '../../catalog/types'
import { assertCanvasAssistantAction, beginCanvasAssistantTurn, scopedCanvasParams, verifyCanvasScopeToken } from '../../capabilityCore/canvasAssistantScope'
import { prepareHermesMcpProfiles } from '../../capabilityCore/hermesMcpRegistration'

vi.mock('electron', () => ({ app: { getAppPath: () => process.cwd() } }))
vi.mock('../../capabilityCore/lockfile', () => ({ readMcpPort: () => 49152 }))
vi.mock('../../capabilityCore/security', () => ({ readToken: () => 'fixture-canvas-token' }))
const state = vi.hoisted(() => ({ catalog: {} as CatalogState }))
vi.mock('../../catalog/catalogStore', () => ({ readCatalog: () => state.catalog }))
let root: string
const board = { projectId: 'isolated-project', canvasId: 'board-one' }
const scope = { ...board, threadId: 'active-chat' }
const profile = `canvas-${crypto.createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 20)}`
const runtime = { provider: 'custom' as const, model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'fixture-selected-key' }
const home = () => path.join(root, 'profiles', profile)

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-canvas-profile-'))
  vi.stubEnv('HERMES_HOME', root)
  state.catalog = { version: 3, vendors: [], models: [], mappings: [], apiKeysByVendor: {},
    botModelRevision: 9, defaultTextModel: { vendorKey: 'offline-bot', modelKey: 'unavailable' } } as unknown as CatalogState
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

it('starts a separate project profile for identical canvas and chat IDs without inheriting the old profile', () => {
  const first = ensureCanvasAssistantProfile(scope, runtime)
  const other = ensureCanvasAssistantProfile({ ...scope, projectId: 'separate-project' }, runtime)
  expect(other).not.toBe(first)
  expect(ensureCanvasAssistantProfile(scope, runtime)).toBe(first)
  for (const id of [first, other]) {
    const config = parse(fs.readFileSync(path.join(root, 'profiles', id, 'config.yaml'), 'utf8'))
    expect(config.memory).toMatchObject({ memory_enabled: false, user_profile_enabled: false })
  }
})

it('provisions the canvas runtime even when a global BOT selection is unavailable', () => {
  expect(ensureCanvasAssistantProfile(scope, runtime)).toBe(profile)
  const config = parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8'))
  expect(config.model).toMatchObject({ provider: 'deepseek', default: runtime.model, base_url: runtime.baseUrl })
  expect(fs.readFileSync(path.join(home(), '.env'), 'utf8')).toContain(`DEEPSEEK_API_KEY=${runtime.apiKey}`)
  expect(fs.existsSync(path.join(home(), BOT_SELECTION_FILE))).toBe(false)
  expect(config.toolsets).toEqual([`canvas_${profile.slice(7)}_v11`])
  expect(config.tools.tool_search.enabled).toBe('off')
  expect(config.plugins.enabled).toEqual([CANVAS_TOOL_PROTOCOL_PLUGIN])
  for (const file of ['__init__.py', 'plugin.yaml']) {
    expect(fs.readFileSync(path.join(home(), 'plugins', CANVAS_TOOL_PROTOCOL_PLUGIN, file)))
      .toEqual(fs.readFileSync(path.join('resources', 'hermes-plugins', CANVAS_TOOL_PROTOCOL_PLUGIN, file)))
  }
  const authorization = config.mcp_servers[config.toolsets[0]].headers.Authorization
  expect(verifyCanvasScopeToken(authorization.slice('Bearer '.length))).toEqual({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
  expect(config.memory.memory_enabled).toBe(false)
})

it('registers only the tools the current writing turn needs on the same profile', () => {
  for (const mode of ['directory', 'writingSkill', 'attachments', 'preview', 'directory'] as const) {
    expect(ensureCanvasAssistantProfile(scope, runtime, mode)).toBe(profile)
    const config = parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8'))
    if (mode === 'preview') {
      expect(config.toolsets).toEqual([])
      expect(config.mcp_servers).toEqual({})
      continue
    }
    const version = { directory: 11, writingSkill: 12, attachments: 14 }[mode]
    const server = config.mcp_servers[`canvas_${profile.slice(7)}_v${version}`]
    const token = server.headers.Authorization.slice(7)
    expect(verifyCanvasScopeToken(token)?.toolDirectory).toBe(mode === 'directory' || undefined)
    if (mode === 'writingSkill') expect(server.tools.include).toEqual(['oxlyc_load_canvas_skill'])
    if (mode === 'attachments') expect(server.tools.include).toEqual(['oxlyc_read_chat_attachment'])
  }
})

it('isolates plain chat from existing tools, transcripts and legacy canvas instructions across restarts', () => {
  const legacyHome = path.join(root, 'profiles', canvasProfileName(board))
  fs.mkdirSync(legacyHome, { recursive: true })
  fs.writeFileSync(path.join(legacyHome, 'SOUL.md'), '# 旧画布指令')
  expect(ensureCanvasAssistantProfile(scope, runtime)).toBe(profile)
  fs.writeFileSync(path.join(home(), 'state.db'), 'existing tool transcript')
  const config = fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')
  const chat = ensureCanvasAssistantProfile(scope, runtime, 'plainChat')
  expect(chat).toMatch(/^canvas-[a-f0-9]{20}$/)
  expect(chat).not.toBe(profile)
  const chatHome = path.join(root, 'profiles', chat)
  expect(fs.existsSync(path.join(chatHome, 'state.db'))).toBe(false)
  fs.writeFileSync(path.join(chatHome, 'state.db'), 'independent transcript')
  prepareHermesMcpProfiles(root)
  expect(ensureCanvasAssistantProfile(scope, runtime, 'plainChat')).toBe(chat)
  expect(fs.readFileSync(path.join(chatHome, 'SOUL.md'), 'utf8')).not.toMatch(/画布|读取/)
  const plain = parse(fs.readFileSync(path.join(chatHome, 'config.yaml'), 'utf8'))
  expect(plain.toolsets).toEqual([])
  expect(plain.platform_toolsets.api_server).toEqual([])
  expect(plain.mcp_servers).toEqual({})
  expect(plain.plugins.enabled).toEqual([])
  expect(plain.memory).toEqual({ memory_enabled: false, user_profile_enabled: false })
  expect(fs.readFileSync(path.join(chatHome, 'state.db'), 'utf8')).toBe('independent transcript')
  expect(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')).toBe(config)
  expect(fs.readFileSync(path.join(home(), 'SOUL.md'), 'utf8')).toBe('# 旧画布指令')
  expect(fs.readFileSync(path.join(home(), 'state.db'), 'utf8')).toBe('existing tool transcript')
  for (const key of ['projectId', 'canvasId', 'threadId']) {
    expect(canvasProfileName({ ...scope, [key]: 'other' }, 'plainChat')).not.toBe(chat)
  }
})

it('repairs a canvas with legacy BOT selection without rewriting chats or real BOT defaults', () => {
  fs.mkdirSync(home(), { recursive: true })
  const saved = JSON.stringify({ version: 2, source: 'hermes', provider: 'custom:old-bot', model: 'old-model', globalRevision: 9 })
  fs.writeFileSync(path.join(home(), BOT_SELECTION_FILE), saved)
  fs.writeFileSync(path.join(home(), 'config.yaml'), 'model: {provider: "custom:old-bot", default: old-model}\ntools: {tool_search: {enabled: auto}, auto_connect: false}\n')
  fs.writeFileSync(path.join(home(), '.env'), 'API_SERVER_KEY=fixture-existing-server-key\nKEEP_SETTING=unchanged\n')
  fs.writeFileSync(path.join(home(), 'state.db'), 'existing conversations')
  ensureCanvasAssistantProfile(scope, runtime)
  expect(parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')).model.provider).toBe('deepseek')
  expect(parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')).tools).toMatchObject({
    auto_connect: false, tool_search: { enabled: 'off' },
  })
  const env = fs.readFileSync(path.join(home(), '.env'), 'utf8')
  expect(env).toContain(`DEEPSEEK_API_KEY=${runtime.apiKey}`)
  expect(env).toContain('API_SERVER_KEY=fixture-existing-server-key')
  expect(env).toContain('KEEP_SETTING=unchanged')
  expect(fs.readFileSync(path.join(home(), 'state.db'), 'utf8')).toBe('existing conversations')
  expect(fs.readFileSync(path.join(home(), BOT_SELECTION_FILE), 'utf8')).toBe(saved)
  // A real BOT continues to honor that same native saved choice.
  const bot = path.join(root, 'profiles', 'real-bot')
  fs.mkdirSync(bot, { recursive: true })
  fs.writeFileSync(path.join(bot, BOT_SELECTION_FILE), saved)
  expect(syncSavedBotModel(bot)).toBe(true)
  expect(fs.existsSync(path.join(bot, 'config.yaml'))).toBe(false)
})

it('keeps concurrent chats on the same canvas bound to their own tools and models', () => {
  const legacyHome = path.join(root, 'profiles', canvasProfileName(board))
  fs.mkdirSync(legacyHome, { recursive: true })
  fs.writeFileSync(path.join(legacyHome, 'SOUL.md'), '# 我的画布助手')
  const chats = [
    { threadId: 'one', model: 'first-model' },
    { threadId: 'two', model: 'second-model' },
  ].map(({ threadId, model }) => {
    const owner = { ...scope, threadId }
    const name = ensureCanvasAssistantProfile(owner, { ...runtime, model })
    return { owner, model, home: path.join(root, 'profiles', name) }
  })
  expect(chats[0].home).not.toBe(chats[1].home)
  for (const chat of chats) {
    const file = path.join(chat.home, 'config.yaml')
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('127.0.0.1:49152/', '127.0.0.1:49151/'))
  }
  prepareHermesMcpProfiles(root)
  for (const chat of chats) {
    const config = parse(fs.readFileSync(path.join(chat.home, 'config.yaml'), 'utf8'))
    const server = config.mcp_servers[config.toolsets[0]]
    expect(config.model.default).toBe(chat.model)
    expect(server.url).toContain(':49152/')
    expect(verifyCanvasScopeToken(server.headers.Authorization.slice(7))).toEqual({ ...chat.owner, attachmentReader: 'hermes', toolDirectory: true })
    expect(fs.readFileSync(path.join(chat.home, 'SOUL.md'), 'utf8')).toBe('# 我的画布助手')
  }
})

it('binds the generation tool in the installed Hermes config to the requesting thread', () => {
  // Old callers used to provision a board-only profile while opening a thread-bound turn.
  // @ts-expect-error A board-only caller cannot create a new Hermes chat profile.
  expect(() => ensureCanvasAssistantProfile(board, runtime)).toThrow('绑定画布助手对话')
  expect(fs.existsSync(path.join(root, 'profiles', canvasProfileName(board)))).toBe(false)
  const finish = beginCanvasAssistantTurn({ ...scope, agent: 'hermes' })
  try {
    ensureCanvasAssistantProfile(scope, runtime)
    const config = parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8'))
    const authorization = config.mcp_servers[config.toolsets[0]].headers.Authorization
    const signedScope = verifyCanvasScopeToken(authorization.slice(7))!
    const params = scopedCanvasParams(signedScope, 'generate', {})
    expect(() => assertCanvasAssistantAction(params, 'generate')).not.toThrow()
    finish()
    expect(() => scopedCanvasParams(signedScope, 'generate', {})).toThrow('没有执行')
    expect(() => assertCanvasAssistantAction(params, 'generate')).toThrow('过期')
  } finally { finish() }
})

it('updates the app-owned canvas identity on resume and preserves a customized identity', () => {
  fs.mkdirSync(home(), { recursive: true })
  const soul = path.join(home(), 'SOUL.md')
  fs.writeFileSync(soul, '# 画布助手\r\n\r\n你是独立的 Hermes 画布助手，只操作绑定的项目画布。根据用户明确的要求编辑，先读取再修改，修改后核对结果。普通讨论不需要修改画布。不要处理剧组任务或访问其他项目。\r\n')
  ensureCanvasAssistantProfile(scope, runtime)
  expect(fs.readFileSync(soul, 'utf8')).toContain('创建、复用子项目')
  fs.writeFileSync(soul, '# 我的自定义助手\n')
  ensureCanvasAssistantProfile(scope, runtime)
  expect(fs.readFileSync(soul, 'utf8')).toBe('# 我的自定义助手\n')
})

it('upgrades existing canvas profiles before the gateway first discovers plugins', () => {
  const server = `canvas_${profile.slice(7)}_v5`
  const previous = `plugins:\n  enabled: []\nmcp_servers:\n  ${server}:\n    url: http://127.0.0.1:49152/mcp/canvas\n`
  fs.mkdirSync(home(), { recursive: true })
  const config = path.join(home(), 'config.yaml')
  fs.writeFileSync(config, previous)
  const other = path.join(root, 'profiles', 'canvas-1234567890abcdef1234')
  fs.mkdirSync(other)
  fs.writeFileSync(path.join(other, 'config.yaml'), previous.replace(server, 'other'))
  prepareHermesMcpProfiles(root)
  const upgraded = fs.readFileSync(config, 'utf8')
  expect(parse(upgraded)).toEqual({ ...parse(previous), plugins: { enabled: [CANVAS_TOOL_PROTOCOL_PLUGIN] } })
  expect(fs.existsSync(path.join(home(), 'plugins', CANVAS_TOOL_PROTOCOL_PLUGIN, '__init__.py'))).toBe(true)
  expect(fs.existsSync(path.join(other, 'plugins'))).toBe(false)
  prepareHermesMcpProfiles(root)
  expect(fs.readFileSync(config, 'utf8')).toEqual(upgraded)
})

it('moves an authenticated existing canvas connection to the live MCP port before discovery', () => {
  ensureCanvasAssistantProfile(scope, runtime)
  const file = path.join(home(), 'config.yaml')
  const live = fs.readFileSync(file, 'utf8')
  const stale = live.replace('127.0.0.1:49152/', '127.0.0.1:49153/').replace('enabled: off', 'enabled: auto')
  fs.writeFileSync(file, stale)
  prepareHermesMcpProfiles(root)
  expect(parse(fs.readFileSync(file, 'utf8'))).toEqual(parse(live))

  // An old or edited signature must never be used to issue a new capability at startup.
  const invalid = stale.replace(/Bearer(\s+)/, 'Bearer$1invalid.')
  expect(invalid).not.toBe(stale)
  fs.writeFileSync(file, invalid)
  prepareHermesMcpProfiles(root)
  expect(fs.readFileSync(file, 'utf8')).toBe(invalid)
  // Only a new authenticated canvas turn knows the binding independently of the on-disk token.
  ensureCanvasAssistantProfile(scope, runtime)
  const repaired = parse(fs.readFileSync(file, 'utf8')).mcp_servers[`canvas_${profile.slice(7)}_v11`]
  expect(repaired.url).toContain('127.0.0.1:49152/')
  expect(verifyCanvasScopeToken(repaired.headers.Authorization.slice(7))).toEqual({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
})

it('updates rotated credentials and clears the previous endpoint when the selected API changes', () => {
  ensureCanvasAssistantProfile(scope, runtime)
  ensureCanvasAssistantProfile(scope, { ...runtime, apiKey: 'fixture-rotated-key' })
  expect(fs.readFileSync(path.join(home(), '.env'), 'utf8')).toContain('DEEPSEEK_API_KEY=fixture-rotated-key')
  ensureCanvasAssistantProfile(scope, { provider: 'anthropic', model: 'fixture-claude', apiKey: 'fixture-anthropic', baseUrl: 'https://api.anthropic.com' })
  const env = fs.readFileSync(path.join(home(), '.env'), 'utf8')
  expect(env).not.toContain('DEEPSEEK_API_KEY')
  expect(env).not.toContain('OPENAI_API_KEY')
  expect(env).toContain('ANTHROPIC_API_KEY=fixture-anthropic')
  expect(parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')).model.provider).toBe('anthropic')
})
