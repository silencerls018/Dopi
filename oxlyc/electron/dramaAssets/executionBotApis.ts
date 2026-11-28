import fs from 'node:fs'
import path from 'node:path'
import { parseEnv } from 'node:util'
import { parseDocument } from 'yaml'
import { BOT_SELECTION_FILE, type BotModelSelection } from '../bots/botModelConfig'
import { projectBotHome } from '../bots/projectBotHome'
import { isLegacyNativeTextVendor } from '../shared/legacyNativeTextBridge'
import { isNativeTextBridgeEnabled } from '../settings/nativeTextCompatibility'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import type { PrivateConnection } from './executionApis'

type Provider = { base_url?: unknown; default_model?: unknown; models?: unknown; transport?: unknown; api_key?: unknown; key_env?: unknown }

function projectFile(root: string, folder: string, name: string) {
  const file = resolveWorkspaceRelativePath(root, path.relative(root, path.join(folder, name)))
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return ''
  return fs.readFileSync(file, 'utf8')
}

function botProtocol(transport: unknown) {
  if (!transport || transport === 'chat_completions') return 'openai-compatible'
  if (transport === 'codex_responses' || transport === 'responses') return 'openai-responses'
  return transport === 'anthropic_messages' ? 'anthropic' : 'unsupported'
}

function privateBotRows(root: string, folder: string, profile: string): PrivateConnection[] {
  const config = projectFile(root, folder, 'config.yaml')
  if (!config) return []
  const document = parseDocument(config)
  if (document.errors.length) throw new Error('BOT 配置无法解析')
  const data = document.toJS()
  const saved: BotModelSelection = JSON.parse(projectFile(root, folder, BOT_SELECTION_FILE) || '{}')
  const entries = new Map(Object.entries<Provider>(data?.providers || {}))
  const selected = saved.source === 'hermes' ? saved.provider?.replace(/^custom:/, '') : undefined
  if (selected && !entries.has(selected)) entries.set(selected, {})
  const result: PrivateConnection[] = []
  for (const [provider, config] of entries) {
    // The application's catalog connections and automatic profile overlays have their own entries.
    if (provider.startsWith('oxlyc-') || !config || typeof config !== 'object') continue
    const models = new Set<string>()
    if (typeof config.default_model === 'string' && config.default_model.trim()) models.add(config.default_model.trim())
    if (selected === provider && saved.model) models.add(saved.model)
    const listed = Array.isArray(config.models) ? config.models : Object.keys(config.models || {})
    for (const model of listed) {
      const name = typeof model === 'string' ? model : model?.id
      if (typeof name === 'string' && name.trim()) models.add(name)
    }
    const endpoint = String(config.base_url || '').trim()
    let key = typeof config.api_key === 'string' && !config.api_key.trim().startsWith('$') ? config.api_key.trim() : ''
    // Hermes profile secrets are local to this explicit provider. Never substitute process.env or
    // the gateway's listener token when a profile lacks its configured credential.
    if (!key && typeof config.key_env === 'string' && /^[A-Z][A-Z0-9_]*_API_KEY$/.test(config.key_env) && !config.key_env.startsWith('OXLYC_')) {
      const env = parseEnv(projectFile(root, folder, '.env'))
      const boundUrl = env[config.key_env.replace(/_API_KEY$/, '_BASE_URL')]
      if (boundUrl && boundUrl.replace(/\/+$/, '') === endpoint.replace(/\/+$/, '')) key = env[config.key_env] || ''
    }
    if (!key.trim()) continue
    for (const model of models.size ? models : ['']) {
      result.push({ source: 'bot', owner: JSON.stringify([profile, provider]), name: '项目 BOT · ' + profile + ' · ' + provider,
        model, endpoint, protocol: botProtocol(config.transport), credentials: key ? () => key : undefined,
        reason: (isLegacyNativeTextVendor(model) || isLegacyNativeTextVendor(provider)) && !isNativeTextBridgeEnabled()
          ? '账号文本兼容模式已关闭' : !endpoint || !key ? '此模型需在所属 Hermes BOT 网关中调用' : undefined })
    }
  }
  return result
}

/** Read only the project's materialized profiles. Listing sources must not start gateways or copy credentials. */
export function dramaBotConnections(root: string): PrivateConnection[] {
  const home = projectBotHome({ dir: root })
  if (!fs.existsSync(home)) return []
  const profiles = resolveWorkspaceRelativePath(root, path.relative(root, path.join(home, 'profiles')))
  const folders = [{ profile: 'default', folder: home }]
  if (fs.existsSync(profiles)) {
    for (const item of fs.readdirSync(profiles, { withFileTypes: true })) {
      if (item.isDirectory() && /^[\w-]+$/.test(item.name)) folders.push({ profile: item.name, folder: path.join(profiles, item.name) })
    }
  }
  return folders.flatMap(({ profile, folder }) => {
    try { return privateBotRows(root, folder, profile) }
    catch { return [] }
  })
}
