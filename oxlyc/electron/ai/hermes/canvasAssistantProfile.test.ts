import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse } from 'yaml'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ensureCanvasAssistantProfile } from './canvasAssistantProfile'
import { BOT_SELECTION_FILE, syncSavedBotModel } from '../../bots/botModelConfig'
import { type CatalogState } from '../../catalog/types'
import { verifyCanvasScopeToken } from '../../capabilityCore/canvasAssistantScope'

vi.mock('../../capabilityCore/lockfile', () => ({ readMcpPort: () => 49152 }))
vi.mock('../../capabilityCore/security', () => ({ readToken: () => 'fixture-canvas-token' }))
const state = vi.hoisted(() => ({ catalog: {} as CatalogState }))
vi.mock('../../catalog/catalogStore', () => ({ readCatalog: () => state.catalog }))
let root: string
const scope = { projectId: 'isolated-project', canvasId: 'board-one' }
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

it('provisions the canvas runtime even when a global BOT selection is unavailable', () => {
  expect(ensureCanvasAssistantProfile(scope, runtime)).toBe(profile)
  const config = parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8'))
  expect(config.model).toMatchObject({ provider: 'deepseek', default: runtime.model, base_url: runtime.baseUrl })
  expect(fs.readFileSync(path.join(home(), '.env'), 'utf8')).toContain(`DEEPSEEK_API_KEY=${runtime.apiKey}`)
  expect(fs.existsSync(path.join(home(), BOT_SELECTION_FILE))).toBe(false)
  expect(config.toolsets).toEqual([`canvas_${profile.slice(7)}_v5`])
  const authorization = config.mcp_servers[config.toolsets[0]].headers.Authorization
  expect(verifyCanvasScopeToken(authorization.slice('Bearer '.length))).toEqual({ ...scope, attachmentReader: 'hermes' })
  expect(config.memory.memory_enabled).toBe(false)
})

it('repairs a canvas with legacy BOT selection without rewriting chats or real BOT defaults', () => {
  fs.mkdirSync(home(), { recursive: true })
  const saved = JSON.stringify({ version: 2, source: 'hermes', provider: 'custom:old-bot', model: 'old-model', globalRevision: 9 })
  fs.writeFileSync(path.join(home(), BOT_SELECTION_FILE), saved)
  fs.writeFileSync(path.join(home(), 'config.yaml'), 'model: {provider: "custom:old-bot", default: old-model}\n')
  fs.writeFileSync(path.join(home(), '.env'), 'API_SERVER_KEY=fixture-existing-server-key\nKEEP_SETTING=unchanged\n')
  fs.writeFileSync(path.join(home(), 'state.db'), 'existing conversations')
  ensureCanvasAssistantProfile(scope, runtime)
  expect(parse(fs.readFileSync(path.join(home(), 'config.yaml'), 'utf8')).model.provider).toBe('deepseek')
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
