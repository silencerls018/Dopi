import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { isMap, isScalar, isSeq, parseDocument, Scalar, type Document } from 'yaml'
import { renameSyncWithRetry } from '../jsonFile'
import { hermesConfigPath as resolveConfigPath, hermesProfileHome as resolveProfileHome, hermesActiveProfile } from '../ai/hermes/hermesHome'
import { withLibtvMcpRegistration } from '../catalog/libtvMcpProfiles'
import { libtvMcpConfigured } from '../catalog/libtvMcpStore'
import { canvasProfileName, CANVAS_TOOL_PROTOCOL_PLUGIN } from '../ai/hermes/canvasAssistantConfig'
import { ensureProfilePluginEnabled } from '../ai/hermes/roleProfileConfig'
import { installCanvasToolProtocol } from '../ai/hermes/roleWikiPlugin'
import { CANVAS_ASSISTANT_MCP_PATH, verifyCanvasScopeToken } from './canvasAssistantScope'
import { readMcpPort } from './lockfile'

const SERVER_NAME = 'oxlyc'
const SAFE_PROFILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

function refreshCanvasBridge(text: string, doc: Document, profile: string, server: string): string {
  const port = readMcpPort()
  if (!port) return text
  const base = ['mcp_servers', server]
  const url = doc.getIn([...base, 'url'])
  const liveUrl = `http://127.0.0.1:${port}${CANVAS_ASSISTANT_MCP_PATH}`
  if (typeof url !== 'string' || !/^http:\/\/127\.0\.0\.1:\d+\/mcp\/canvas$/.test(url)) return text
  const auth = doc.getIn([...base, 'headers', 'Authorization'])
  const scope = typeof auth === 'string' && auth.startsWith('Bearer ') ? verifyCanvasScopeToken(auth.slice(7)) : null
  if (!scope || scope.turnLease) return text
  if (profile !== canvasProfileName(scope)) return text
  const searchMode = ['tools', 'tool_search', 'enabled']
  const tools = doc.get('tools', true)
  const search = doc.getIn(['tools', 'tool_search'], true)
  const updateSearch = (tools === undefined || isMap(tools)) && (search === undefined || isMap(search))
    && doc.getIn(searchMode) !== 'off'
  if (url === liveUrl && !updateSearch) return text
  if (url !== liveUrl) doc.setIn([...base, 'url'], liveUrl)
  if (updateSearch) doc.setIn(searchMode, 'off')
  return doc.toString()
}

/** Hermes caches MCP connections by server name across multiplexed profiles. */
export function oxlycMcpServerName(profile: string): string {
  return profile === 'oxlyc' ? SERVER_NAME : `oxlyc_${createHash('sha256').update(profile).digest('hex').slice(0, 16)}`
}

export function configuredHermesProfiles(root: string) {
  const profiles = [{ name: 'default', home: root }]
  const directory = path.join(root, 'profiles')
  if (fs.existsSync(directory)) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && SAFE_PROFILE_RE.test(entry.name)) {
        profiles.push({ name: entry.name, home: path.join(directory, entry.name) })
      }
    }
  }
  return profiles.filter(profile => fs.existsSync(path.join(profile.home, 'config.yaml')))
}

/** Prepare existing registrations before spawn and count configured profiles for the cold-start budget. */
export function prepareHermesMcpProfiles(root: string): number {
  const profiles = configuredHermesProfiles(root)
  for (const profile of profiles) {
    const configPath = path.join(profile.home, 'config.yaml')
    const text = fs.readFileSync(configPath, 'utf8')
    // Multiplex discovers existing canvas profiles at startup and caches even an empty plugin list.
    // Upgrade the app-owned profile before that discovery, including when it is opened much later.
    const doc = parseDocument(text)
    const servers = doc.get('mcp_servers', true)
    if (doc.errors.length || !isMap(servers)) continue
    const canvasServerPattern = /^canvas-[a-f0-9]{20}$/.test(profile.name)
      ? new RegExp(`^canvas_${profile.name.slice(7)}(?:_v[0-9]+)?$`) : null
    const server = servers.items.map(pair => isScalar(pair.key) ? String(pair.key.value) : '')
      .find(key => canvasServerPattern?.test(key))
    if (server) {
      const current = refreshCanvasBridge(text, doc, profile.name, server)
      const next = installCanvasToolProtocol(profile.home) ? ensureProfilePluginEnabled(current, CANVAS_TOOL_PROTOCOL_PLUGIN) : current
      if (next !== text) atomicWrite(configPath, next)
      continue
    }
    const name = oxlycMcpServerName(profile.name)
    if (!servers.has(name) && !servers.has(SERVER_NAME)) continue
    if (!migrateBridgeName(doc, name)) continue
    const next = doc.toString({ lineWidth: 0 })
    atomicWrite(configPath, next)
    if (fs.readFileSync(configPath, 'utf8') !== next) {
      throw new Error(`Hermes MCP configuration verification failed for profile ${profile.name}`)
    }
  }
  return profiles.length
}

export type OxlycMcpRegistration = {
  /** Hermes profile 的 config.yaml 绝对路径。 */
  configPath: string
  /** 是否已存在 oxlyc 条目。 */
  installed: boolean
}

/** 解析 Hermes profile 的 HERMES_HOME（与 runtimeManager 的 --profile 同源）。 */
export function hermesProfileHome(profile = 'oxlyc', homeDir?: string): string {
  if (homeDir === undefined) return resolveProfileHome(profile)
  const safeProfile = SAFE_PROFILE_RE.test(profile) ? profile : 'oxlyc'
  const root = path.join(path.resolve(homeDir), '.hermes')
  return safeProfile === 'default' ? root : path.join(root, 'profiles', safeProfile)
}

/** 取 Hermes profile config.yaml 路径。 */
export function hermesConfigPath(profile = 'oxlyc', homeDir?: string): string {
  if (homeDir === undefined) return resolveConfigPath(profile)
  return path.join(hermesProfileHome(profile, homeDir), 'config.yaml')
}

/** Register the authenticated local server in Hermes' profile, including flow-style and JSON configs. */
export function registerOxlycMcpInHermes(input: {
  /** Hermes MCP HTTP server 的完整 URL，如 http://127.0.0.1:49152/mcp */
  url: string
  /** oxlyc capability token（Bearer 鉴权）。 */
  token: string
  /** Hermes profile 名（默认 oxlyc）。 */
  profile?: string
  /** Connect the DOPI-managed main profile's Webapp (CLI) toolset as well. */
  officialWebapp?: boolean
  /** 覆盖 homeDir（测试注入）。 */
  homeDir?: string
}): { configPath: string; installed: boolean } | null {
  const profile = input.profile || hermesActiveProfile()
  if (!SAFE_PROFILE_RE.test(profile)) return null
  const serverName = oxlycMcpServerName(profile)
  const configPath = hermesConfigPath(profile, input.homeDir)
  const safeUrl = input.url.trim()
  const safeToken = input.token.trim()
  if (!/^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(safeUrl)) return null
  if (!safeToken) return null

  try {
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    const text = fs.existsSync(configPath) ? fs.readFileSync(configPath, 'utf8') : ''
    const doc = parseDocument(text)
    if (doc.errors.length || (doc.contents !== null && !isMap(doc.contents))) return null
    const servers = doc.get('mcp_servers')
    if (servers !== undefined && servers !== null && !isMap(servers)) return null
    if (!isMap(servers)) doc.set('mcp_servers', doc.createNode({}))
    let changed = migrateBridgeName(doc, serverName)
    const base = ['mcp_servers', serverName]
    const fields: [string[], string | number | boolean][] = [
      [['url'], safeUrl], [['headers', 'Authorization'], `Bearer ${safeToken}`], [['enabled'], true], [['timeout'], 600],
    ]
    for (const [keys, value] of fields) {
      const field = [...base, ...keys]
      if (doc.getIn(field) === value) continue
      const node = new Scalar(value)
      if (typeof value === 'string') node.type = Scalar.QUOTE_DOUBLE
      doc.setIn(field, node)
      changed = true
    }
    if (input.officialWebapp && enableWebappCanvasTools(doc, serverName)) changed = true
    const local = changed ? doc.toString({ lineWidth: 0 }) : text
    const next = withLibtvMcpRegistration(local, safeUrl.replace(/\/mcp$/, '/libtv-mcp'), safeToken, libtvMcpConfigured(), profile)
    atomicWrite(configPath, next)
    return { configPath, installed: true }
  } catch {
    return null
  }
}

export function enableWebappCanvasTools(doc: Document, name: string): boolean {
  const field = ['platform_toolsets', 'cli']
  const saved = doc.getIn(field, true)
  // Legacy hermes config set sometimes stored a list as a quoted string.
  const legacyList = isScalar(saved) && typeof saved.value === 'string' && saved.value.trim().startsWith('[')
    ? parseDocument(saved.value) : undefined
  const cli = legacyList && !legacyList.errors.length ? legacyList.contents : saved
  if (!isSeq(cli)) return false // The default CLI toolset already includes enabled servers.
  const entries = cli.items.map(item => isScalar(item) ? item.value : undefined)
  const servers = doc.get('mcp_servers', true)
  const isServer = (entry: unknown) => typeof entry === 'string' && isMap(servers)
    && (servers.has(entry) || (entry.startsWith('mcp-') && servers.has(entry.slice(4))))
  // Native empty/no_mcp lists opt out. On a nonempty list without an
  // explicit server, adding the first server would hide every other MCP.
  if (entries.includes('no_mcp') || !entries.some(isServer) ||
      entries.includes(name) || entries.includes('mcp-' + name)) return false
  cli.add(new Scalar(name))
  if (cli !== saved) doc.setIn(field, cli)
  return true
}

function migrateBridgeName(doc: Document, name: string): boolean {
  let changed = false
  const servers = doc.get('mcp_servers', true)
  if (name !== SERVER_NAME && isMap(servers)) {
    const legacy = servers.items.find(pair => isScalar(pair.key) && pair.key.value === SERVER_NAME)
    if (legacy && isScalar(legacy.key)) {
      if (servers.has(name)) servers.delete(SERVER_NAME)
      else legacy.key.value = name
      changed = true
    }
  }
  // Migrate existing opt-ins/opt-outs even when the official settings UI saved inline lists.
  const platforms = doc.get('platform_toolsets', true)
  const lists = [doc.get('toolsets', true), doc.getIn(['agent', 'disabled_toolsets'], true),
    ...(isMap(platforms) ? platforms.items.map(pair => pair.value) : [])]
  for (const list of lists) {
    if (!isSeq(list)) continue
    for (const item of list.items) {
      if (isScalar(item) && item.value !== name && (item.value === SERVER_NAME || item.value === 'mcp-oxlyc')) {
        item.value = name
        changed = true
      }
    }
  }
  return changed
}

function atomicWrite(target: string, content: string): string | null {
  // Re-registering an unchanged endpoint must not invalidate project profile
  // preparation or make Hermes reconcile an unchanged MCP configuration.
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content) return null
  let backupPath: string | null = null
  if (fs.existsSync(target)) {
    backupPath = `${target}.oxlyc-mcp-backup`
    fs.copyFileSync(target, backupPath)
  }
  const tmp = `${target}.oxlyc-mcp-tmp`
  fs.writeFileSync(tmp, content, 'utf8')
  renameSyncWithRetry(tmp, target)
  return backupPath
}

/** 读取 Hermes config 是否已注册 oxlyc MCP server（供设置页显示状态）。 */
export function readOxlycMcpInstalled(profile = 'oxlyc', homeDir?: string): OxlycMcpRegistration {
  const configPath = hermesConfigPath(profile, homeDir)
  try {
    const text = fs.readFileSync(configPath, 'utf8')
    const doc = parseDocument(text)
    return { configPath, installed: !doc.errors.length && doc.hasIn(['mcp_servers', oxlycMcpServerName(profile)]) }
  } catch {
    return { configPath, installed: false }
  }
}
