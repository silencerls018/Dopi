// 能力核 · 接入 MCP 客户端的配置读写（见 docs/archive/plan/2026-06-22-multi-client-mcp-connect.md
// + docs/archive/plan/2026-06-24-packaged-mcp-stdio-server.md）。
//
// 「一键接入」就靠这一层：算出 oxlyc MCP server 启动条目 → 把 oxlyc 条目合并进各客户端的配置文件。
// 启动条目 = **app 自身二进制 + env OXLYC_MCP_STDIO=1**（main.ts 据此跑进程内 stdio MCP server，
// 见 mcpStdioServer.ts）。打包版二进制永远存在、不依赖用户装 node——根治旧版指向 asar 里不存在的
// node 脚本导致的「Connection closed」握手失败。
// 支持 Claude Code / Codex / Cursor 三个一键，其余助手走 UI 的「复制配置」。
// 安全口径（三客户端一致）：**只写各自固定文件**（非任意路径写）；写前自动备份；**合并而非覆盖**
// （保留用户已有的其它 MCP server）；原子写（tmp→rename）。
// Codex 是 TOML，用块级文本合并（按 [表头] 边界只换我们自己的 [mcp_servers.oxlyc] 块），不引 TOML 依赖（P1）。
import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { renameSyncWithRetry } from '../jsonFile'
import { readToken } from './security'

const SERVER_NAME = 'oxlyc'

export type McpClientKey = 'claude' | 'codex' | 'cursor'
export type McpPolicy = { readOnly: boolean; canvasProfile: boolean }

type ClientSpec = {
  label: string
  format: 'json' | 'toml'
  /** 配置文件绝对路径。 */
  configPath: () => string
}

const CLIENTS: Record<McpClientKey, ClientSpec> = {
  claude: { label: 'Claude Code', format: 'json', configPath: () => path.join(os.homedir(), '.claude.json') },
  cursor: { label: 'Cursor', format: 'json', configPath: () => path.join(os.homedir(), '.cursor', 'mcp.json') },
  codex: { label: 'Codex', format: 'toml', configPath: () => path.join(os.homedir(), '.codex', 'config.toml') },
}

function resolveClient(client?: string): McpClientKey {
  if (client === undefined) return 'claude'
  if (client === 'claude' || client === 'codex' || client === 'cursor') return client
  throw new Error('无法识别接入客户端。原文件未修改。')
}

/** MCP server 启动条目（command/args/env），三客户端共用。 */
export type McpServerEntry = { command: string; args: string[]; env?: Record<string, string> }

/**
 * oxlyc MCP server 条目：让 oxlyc 用**自身可执行文件**以 OXLYC_MCP_STDIO 模式启动 = 进程内 stdio MCP server。
 * 打包版 process.execPath = `/Applications/oxlyc.app/Contents/MacOS/oxlyc`（包内永远存在、无 node 依赖）。
 * dev 下 execPath = node_modules 的 electron，需 args 指明 app 路径（repo 根）让它找到 main。三客户端共用。
 */
export function mcpServerEntry(): McpServerEntry {
  return {
    command: process.execPath,
    args: app.isPackaged ? [] : [app.getAppPath()],
    env: { OXLYC_MCP_STDIO: '1' },
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readPolicy(env: unknown): McpPolicy {
  return {
    readOnly: isRecord(env) && env.DOPI_MCP_READ_ONLY === '1',
    canvasProfile: isRecord(env) && env.DOPI_MCP_PROFILE === 'canvas',
  }
}

/** Rebuild the launcher unconditionally. Only known Dopi policies survive a reconnect. */
function policyEntry(policy: McpPolicy, server = mcpServerEntry()): McpServerEntry {
  return {
    ...server,
    env: {
      ...server.env,
      ...(policy.readOnly && { DOPI_MCP_READ_ONLY: '1' }),
      ...(policy.canvasProfile && { DOPI_MCP_PROFILE: 'canvas' }),
    },
  }
}

function ensureDir(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
}

function atomicWrite(target: string, content: string): string | null {
  ensureDir(target)
  let backupPath: string | null = null
  if (fs.existsSync(target)) {
    backupPath = `${target}.oxlyc-backup`
    fs.copyFileSync(target, backupPath)
  }
  const tmp = `${target}.oxlyc-tmp`
  fs.writeFileSync(tmp, content, 'utf8')
  // Windows：目标（如 Claude/Cursor 配置）被杀毒/编辑器短暂持有会 EPERM，共享重试收口（P2）。
  renameSyncWithRetry(tmp, target)
  return backupPath
}

// ── JSON 客户端（Claude Code / Cursor）：root.mcpServers.oxlyc ─────────────

function readJsonConfig(target: string, forUpdate = false): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(target, 'utf8').replace(/^\uFEFF/, ''))
    if (isRecord(parsed) && (parsed.mcpServers === undefined || isRecord(parsed.mcpServers))) return parsed
    throw new Error('invalid MCP config')
  } catch (error) {
    if (forUpdate && (error as NodeJS.ErrnoException).code !== 'ENOENT')
      throw new Error('无法安全读取现有 MCP 配置，请检查 JSON 格式和文件权限。原文件未修改。', { cause: error })
    return {}
  }
}

function jsonInstalled(target: string): boolean {
  const servers = readJsonConfig(target).mcpServers
  return Boolean(servers && typeof servers === 'object' && (servers as Record<string, unknown>)[SERVER_NAME])
}

function jsonSnippet(server: McpServerEntry): string {
  return JSON.stringify({ mcpServers: { [SERVER_NAME]: server } }, null, 2)
}

function jsonInstall(target: string, policy?: McpPolicy): string | null {
  const config = readJsonConfig(target, true)
  const servers = isRecord(config.mcpServers) ? config.mcpServers : {}
  const previous = servers[SERVER_NAME]
  if (isRecord(previous) && previous.env !== undefined && !isRecord(previous.env))
    throw new Error('无法安全合并 Dopi 的 env 配置。原文件未修改。')
  const access = isRecord(previous) ? Object.fromEntries(Object.entries(previous).filter(([name]) =>
    ['disabled', 'enabled', 'enabledTools', 'disabledTools', 'alwaysAllow', 'autoApprove'].includes(name))) : {}
  servers[SERVER_NAME] = { ...access, ...policyEntry(policy ?? readPolicy(isRecord(previous) ? previous.env : undefined)) }
  config.mcpServers = servers
  return atomicWrite(target, JSON.stringify(config, null, 2))
}

function jsonUninstall(target: string): void {
  if (!fs.existsSync(target)) return
  const config = readJsonConfig(target, true)
  const servers = config.mcpServers as Record<string, unknown> | undefined
  if (servers && typeof servers === 'object' && servers[SERVER_NAME]) {
    delete servers[SERVER_NAME]
    config.mcpServers = servers
    atomicWrite(target, JSON.stringify(config, null, 2))
  }
}

// ── TOML 客户端（Codex）：[mcp_servers.oxlyc]，块级合并不引依赖 ──────────────

const CODEX_HEADER_RE = /^\s*\[\s*(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*\.\s*(?:oxlyc|"oxlyc"|'oxlyc')\s*\]\s*(?:#.*\r?)?$/
const CODEX_SUBTABLE_RE = /^\s*\[+\s*(?:mcp_servers|"mcp_servers"|'mcp_servers')\s*\.\s*(?:oxlyc|"oxlyc"|'oxlyc')\s*\./

function tomlEscape(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * Codex 的三个默认值对 oxlyc 全都不成立，不显式写就是三种「看着接上了其实用不了」（官方文档核实：
 * developers.openai.com/codex/mcp）：
 * ① startup_timeout_sec 默认 **10s**，而我们的 MCP server 是**整个 Electron app**（实测打包版 0.5s、
 *    dev 并发 6.5–7.6s，冷启更久）。超时 Codex 会**静默丢掉这个 server** → 工具直接不存在 = 用户看到的
 *    「Codex 说不能用」。对照：Codex 自家 node_repl（一个 node 二进制）写的是 120。
 * ② tool_timeout_sec 默认 **60s**，而 oxlyc_generate 是真出图/出视频，视频动辄几分钟 → 必然中途断
 *    = 用户看到的「发消息之后没反应」。
 * ③ default_tools_approval_mode 不写 = 每个工具调用都要人点一次同意，连「列一下项目」都要点。
 *    设 "writes" = 只对**没标 readOnlyHint** 的工具弹确认（标注在 mcpProtocol 的 READ_ONLY_TOOLS）：
 *    查询类静默通过，**花钱的 oxlyc_generate 仍然每次问**——不拿用户的钱换顺滑。
 */
const CODEX_STARTUP_TIMEOUT_SEC = 60
const CODEX_TOOL_TIMEOUT_SEC = 600

function codexBlock(server: McpServerEntry): string {
  const args = server.args.map((arg) => `"${tomlEscape(arg)}"`).join(', ')
  let block = `[mcp_servers.${SERVER_NAME}]\ncommand = "${tomlEscape(server.command)}"\nargs = [${args}]\n`
  block += `startup_timeout_sec = ${CODEX_STARTUP_TIMEOUT_SEC}\n`
  block += `tool_timeout_sec = ${CODEX_TOOL_TIMEOUT_SEC}\n`
  block += `default_tools_approval_mode = "writes"\n`
  const envKeys = server.env ? Object.keys(server.env) : []
  if (envKeys.length) {
    const env = envKeys.map((key) => `${key} = "${tomlEscape(server.env![key])}"`).join(', ')
    block += `env = { ${env} }\n`
  }
  return block
}

function readText(target: string, forUpdate = false): string {
  try {
    return fs.readFileSync(target, 'utf8')
  } catch (error) {
    if (forUpdate && (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return ''
  }
}

function unsupportedCodexConfig(): never {
  throw new Error('无法安全合并 Codex 中的 Dopi 配置。请将 env 放在 [mcp_servers.oxlyc] 下的单行内联表中。原文件未修改。')
}

// Parse only a complete inline table of strings. Matching substrings would mistake
// text inside another variable, a comment or another server for a policy setting.
function inlineCodexEnv(body: string): Record<string, string> {
  const lines = body.split('\n').filter(line => /^\s*(?:env|"env"|'env')\s*[.=]/.test(line))
  if (!lines.length) return {}
  const raw = lines[0].trim().match(/^(?:env|"env"|'env')\s*=\s*\{(.*)\}\s*(?:#.*)?$/)?.[1]
  if (lines.length !== 1 || raw === undefined) unsupportedCodexConfig()
  const env: Record<string, string> = Object.create(null)
  if (!raw.trim()) return env
  const pair = /\s*(?:([A-Za-z0-9_-]+)|"([A-Za-z0-9_-]+)"|'([A-Za-z0-9_-]+)')\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*(,|$)/y
  while (pair.lastIndex < raw.length) {
    const match = pair.exec(raw)
    if (!match || (match[5] && pair.lastIndex === raw.length)) unsupportedCodexConfig()
    const name = match[1] ?? match[2] ?? match[3]
    if (Object.hasOwn(env, name)) unsupportedCodexConfig()
    try {
      env[name] = match[4].startsWith("'") ? match[4].slice(1, -1) : JSON.parse(match[4])
    } catch { unsupportedCodexConfig() }
  }
  return env
}

function codexEnv(text: string) {
  const lines = text.split('\n')
  if (lines.some(line => CODEX_SUBTABLE_RE.test(line)) || lines.filter(line => CODEX_HEADER_RE.test(line)).length > 1)
    unsupportedCodexConfig()
  return inlineCodexEnv(codexBlockBody(text) ?? '')
}

function codexInstalled(target: string): boolean {
  return readText(target).split('\n').some((line) => CODEX_HEADER_RE.test(line))
}

/** 删掉现有 [mcp_servers.oxlyc] 块（从该表头到下一个 [表头] 或 EOF），其它内容原样保留。 */
function removeCodexBlock(text: string): string {
  const out: string[] = []
  let skipping = false
  for (const line of text.split('\n')) {
    if (CODEX_HEADER_RE.test(line)) {
      skipping = true
      continue
    }
    if (skipping && /^\s*\[/.test(line)) skipping = false
    if (!skipping) out.push(line)
  }
  return out.join('\n')
}

function codexInstall(target: string, policy?: McpPolicy): string | null {
  const original = readText(target, true)
  const previous = codexEnv(original)
  const server = policyEntry(policy ?? readPolicy(previous))
  const base = removeCodexBlock(original).replace(/\s*$/, '')
  const next = (base ? `${base}\n\n` : '') + preserveCodexAccess(codexBlockBody(original), codexBlock(server))
  return atomicWrite(target, next)
}

// Reconnecting the launcher must not silently re-enable disabled tools or
// replace the user's approval policy. Preserve complete access-control lines.
function preserveCodexAccess(body: string | null, generated: string): string {
  if (!body) return generated
  const settings = new Map<string, string>()
  for (const line of body.split(/\r?\n/)) {
    const match = /^\s*(["']?)(enabled|disabled_tools|enabled_tools|required|default_tools_approval_mode)\1\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    const [, , key, value] = match
    if (settings.has(key)) unsupportedCodexConfig()
    if (key.endsWith('_tools') && !/^\[.*\]\s*(?:#.*)?$/.test(value))
      throw new Error('无法安全保留 Codex 工具限制。请将工具列表写在同一行。原文件未修改。')
    settings.set(key, line)
  }
  if (!settings.size) return generated
  const approval = settings.get('default_tools_approval_mode')
  if (approval) {
    generated = generated.replace(/^default_tools_approval_mode = .*$/m, () => approval)
    settings.delete('default_tools_approval_mode')
  }
  return settings.size ? generated + [...settings.values()].join('\n') + '\n' : generated
}

function codexUninstall(target: string): void {
  const original = readText(target, true)
  if (!original.split('\n').some(line => CODEX_HEADER_RE.test(line))) return
  codexEnv(original)
  const next = removeCodexBlock(original).replace(/\s*$/, '') + '\n'
  atomicWrite(target, next)
}

// ── 对外 API ───────────────────────────────────────────────────────────

export type McpClientInfo = {
  installed: boolean
  configIssue?: 'unreadable' | 'unsupported'
  configPath: string
  policy: McpPolicy
  snippet: string
  snippets: { standard: string; readOnly: string; canvas: string; readOnlyCanvas: string }
}

export type McpInfo = {
  tokenReady: boolean
  rpcRunning: boolean
  server: McpServerEntry
  /** 每个可一键接入的客户端的状态 + 可复制片段（卡片据此显示 + 默认选已接入的）。 */
  clients: Record<McpClientKey, McpClientInfo>
}

function clientInfo(client: McpClientKey, server: McpServerEntry): McpClientInfo {
  const spec = CLIENTS[client]
  const target = spec.configPath()
  let installed = false
  let configIssue: McpClientInfo['configIssue']
  let env: unknown
  // A hand-edited or unreadable file must not look like a fresh full-access
  // connection. Keep the independent templates available to other clients.
  try {
    if (spec.format === 'toml') {
      const text = readText(target, true)
      installed = codexBlockBody(text) !== null
      try { env = codexEnv(text) } catch { configIssue = 'unsupported' }
    } else {
      const servers = readJsonConfig(target, true).mcpServers
      const current = isRecord(servers) ? servers[SERVER_NAME] : undefined
      installed = current !== undefined
      if (isRecord(current)) env = current.env
      if (installed && (!isRecord(current) || (env !== undefined && !isRecord(env)))) configIssue = 'unsupported'
    }
  } catch {
    configIssue = 'unreadable'
  }
  const policy = readPolicy(env)
  const render = spec.format === 'toml' ? codexBlock : jsonSnippet
  const snippets = {
    standard: render(server),
    readOnly: render(policyEntry({ readOnly: true, canvasProfile: false }, server)),
    canvas: render(policyEntry({ readOnly: false, canvasProfile: true }, server)),
    readOnlyCanvas: render(policyEntry({ readOnly: true, canvasProfile: true }, server)),
  }
  const snippet = policy.canvasProfile
    ? (policy.readOnly ? snippets.readOnlyCanvas : snippets.canvas)
    : (policy.readOnly ? snippets.readOnly : snippets.standard)
  return { installed, configPath: target, policy, snippet: configIssue ? '' : snippet, snippets, configIssue }
}

/** 读接入状态 + 各客户端配置片段。rpcPort 由调用方（appIntegration）传入。 */
export function readMcpInfo(rpcPort: number | null): McpInfo {
  const server = mcpServerEntry()
  return {
    tokenReady: readToken() !== null,
    rpcRunning: typeof rpcPort === 'number' && rpcPort > 0,
    server,
    clients: {
      claude: clientInfo('claude', server),
      codex: clientInfo('codex', server),
      cursor: clientInfo('cursor', server),
    },
  }
}

/** 取 [mcp_servers.oxlyc] 块的正文（到下一个 [表头] 或 EOF）；没这块回 null。 */
function codexBlockBody(text: string): string | null {
  const lines = text.split('\n')
  const start = lines.findIndex((line) => CODEX_HEADER_RE.test(line))
  if (start < 0) return null
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => /^\s*\[/.test(line))
  return (end < 0 ? rest : rest.slice(0, end)).join('\n')
}

function codexConfiguredEntry(target: string): McpServerEntry | null {
  const text = readText(target)
  const body = codexBlockBody(text)
  if (body === null) return null
  // Our generated TOML strings and argument arrays are a JSON-compatible subset.
  // Avoid extracting just the quoted pieces of an unrecognized command line.
  const lines = body.split('\n').map(line => line.trim())
  const commands = lines.filter(line => /^(?:command|"command"|'command')\s*=/.test(line))
  const argumentsList = lines.filter(line => /^(?:args|"args"|'args')\s*=/.test(line))
  if (commands.length !== 1 || argumentsList.length !== 1) return null
  try {
    const command: unknown = JSON.parse(commands[0].slice(commands[0].indexOf('=') + 1))
    const args: unknown = JSON.parse(argumentsList[0].slice(argumentsList[0].indexOf('=') + 1))
    if (typeof command !== 'string' || !Array.isArray(args) || args.some(arg => typeof arg !== 'string')) return null
    return { command, args, env: codexEnv(text) }
  } catch { return null }
}

/** Untrusted client data. Never execute this object directly. */
export function configuredMcpEntry(client?: string): McpServerEntry | null {
  const key = resolveClient(client)
  const spec = CLIENTS[key]
  const target = spec.configPath()
  if (spec.format === 'toml') return codexConfiguredEntry(target)
  const servers = readJsonConfig(target).mcpServers as Record<string, unknown> | undefined
  const entry = servers && typeof servers === 'object' ? servers[SERVER_NAME] : undefined
  if (!isRecord(entry) || typeof entry.command !== 'string' || !entry.command) return null
  const { args = [], env = {} } = entry
  if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string') || !isRecord(env) ||
      Object.values(env).some(value => typeof value !== 'string')) return null
  return { command: entry.command, args, env: env as Record<string, string> }
}

/** Compare against fresh trusted defaults and only ever return those defaults. */
export function mcpProbeEntry(client?: string): McpServerEntry | 'stale' | null {
  const actual = configuredMcpEntry(client)
  if (!actual) {
    const spec = CLIENTS[resolveClient(client)]
    const installed = spec.format === 'toml' ? codexInstalled(spec.configPath()) : jsonInstalled(spec.configPath())
    return installed ? 'stale' : null
  }
  const expected = policyEntry(readPolicy(actual.env))
  if (actual.command !== expected.command || actual.args.length !== expected.args.length ||
      actual.args.some((arg, i) => arg !== expected.args[i])) return 'stale'
  const env = actual.env ?? {}
  const safe = expected.env ?? {}
  if (Object.keys(env).length !== Object.keys(safe).length ||
      Object.keys(safe).some(key => !Object.hasOwn(env, key) || env[key] !== safe[key])) return 'stale'
  return expected
}

function assertMcpPolicy(policy: unknown): asserts policy is McpPolicy {
  if (!isRecord(policy) || Object.keys(policy).length !== 2 ||
      !Object.hasOwn(policy, 'readOnly') || !Object.hasOwn(policy, 'canvasProfile') ||
      typeof policy.readOnly !== 'boolean' || typeof policy.canvasProfile !== 'boolean')
    throw new Error('MCP 接入选项必须包含布尔值 readOnly 和 canvasProfile。原文件未修改。')
}

/** Only policy flags cross IPC. The executable, arguments and environment come from Dopi. */
export function mcpTemplateEntry(policy: unknown): McpServerEntry {
  assertMcpPolicy(policy)
  return policyEntry(policy)
}

/** 一键写入指定客户端：备份 → 合并 oxlyc 条目（保留其它）→ 原子写回。默认 Claude Code。 */
export function installMcp(client?: string, policy?: McpPolicy): { ok: boolean; client: McpClientKey; configPath: string; backupPath: string | null } {
  if (policy !== undefined) assertMcpPolicy(policy)
  const key = resolveClient(client)
  const spec = CLIENTS[key]
  const target = spec.configPath()
  const backupPath = spec.format === 'toml' ? codexInstall(target, policy) : jsonInstall(target, policy)
  return { ok: true, client: key, configPath: target, backupPath }
}

/** 撤销接入指定客户端：删 oxlyc 条目（不碰其它）。文件不存在/没装就当成功。默认 Claude Code。 */
export function uninstallMcp(client?: string): { ok: boolean; client: McpClientKey } {
  const key = resolveClient(client)
  const spec = CLIENTS[key]
  const target = spec.configPath()
  if (spec.format === 'toml') codexUninstall(target)
  else jsonUninstall(target)
  return { ok: true, client: key }
}
