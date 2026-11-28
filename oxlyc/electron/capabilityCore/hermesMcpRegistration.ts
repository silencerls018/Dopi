// Hermes MCP 注册（Phase 4 oxlyc 工具桥）。
//
// 把 oxlyc 的 MCP HTTP server 注册进 Hermes 的 profile config.yaml。
// 各角色使用稳定且独立的 server key，避免 multiplex 按名称缓存时只给首个角色挂载。
// Hermes 用 `--profile oxlyc` 拉起时 HERMES_HOME = <root>/profiles/oxlyc/，
// config.yaml 就在该目录。这里做「合并而非覆盖」：保留 Hermes 已有的其它 mcp_servers。
//
// 不引 YAML 依赖（P1 极简）：用安全的行级合并——只维护我们自己的 `oxlyc:` 条目，
// 其余内容原样保留。config.yaml 是 Hermes 自己写的 YAML，行级插入到 mcp_servers 块内
// 最稳妥（Hermes 的 mcp_config.py 对 config 的读写也是完整 dict 替换，我们对整块做
// 语义化 upsert，不手拼 YAML 结构）。
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { renameSyncWithRetry } from '../jsonFile'
import { hermesConfigPath as resolveConfigPath, hermesProfileHome as resolveProfileHome, hermesActiveProfile } from '../ai/hermes/hermesHome'
import { withLibtvMcpRegistration } from '../catalog/libtvMcpProfiles'
import { libtvMcpConfigured } from '../catalog/libtvMcpStore'

const SERVER_NAME = 'oxlyc'
const SAFE_PROFILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

/** Hermes caches MCP connections by server name across multiplexed profiles. */
export function oxlycMcpServerName(profile: string): string {
  return profile === 'oxlyc' ? SERVER_NAME : `oxlyc_${createHash('sha256').update(profile).digest('hex').slice(0, 16)}`
}

/** Run before spawning the gateway, including before any project has been opened. */
export function prepareHermesMcpProfiles(root: string): void {
  const profiles = [{ name: 'default', home: root }]
  const directory = path.join(root, 'profiles')
  if (fs.existsSync(directory)) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && SAFE_PROFILE_RE.test(entry.name)) {
        profiles.push({ name: entry.name, home: path.join(directory, entry.name) })
      }
    }
  }
  for (const profile of profiles) {
    const configPath = path.join(profile.home, 'config.yaml')
    if (!fs.existsSync(configPath)) continue
    const text = fs.readFileSync(configPath, 'utf8')
    const name = oxlycMcpServerName(profile.name)
    let hasBridge = false
    const migrated = text.replace(/^mcp_servers:[ \t]*\r?\n((?:[ \t]+[^\n]*(?:\n|$)|[ \t]*\r?\n)*)/m, (block) => {
      const legacy = /^ {2}oxlyc:[ \t]*\r?\n((?: {3,}[^\n]*(?:\n|$)|[ \t]*\r?\n)*)/m
      const scoped = new RegExp(`^ {2}${name}:`, 'm').test(block)
      hasBridge = scoped || legacy.test(block)
      if (name === SERVER_NAME) return block
      return block.replace(legacy, (_entry: string, body: string) => scoped ? '' : `  ${name}:\n${body}`)
    })
    if (!hasBridge) continue // Never add a bridge to unrelated user/BOT profiles.
    const next = migratePlatformMcpName(migrated, name)
    if (next !== text) atomicWrite(configPath, next)
    if (fs.readFileSync(configPath, 'utf8') !== next) {
      throw new Error(`Hermes MCP configuration verification failed for profile ${profile.name}`)
    }
  }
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

/**
 * 把 oxlyc MCP server 注册进 Hermes config.yaml。
 * 用行级文本合并：只替换我们自己的 `  oxlyc:` 条目（YAML 二级 key），其它内容原样保留。
 * 采用「按行扫描 + 找到 mcp_servers 块后插入」的策略，避免引入 YAML 依赖且不破坏其它条目。
 *
 * 返回注册结果；任何异常返回 null（调用方只记日志，不阻断 app）。
 */
export function registerOxlycMcpInHermes(input: {
  /** Hermes MCP HTTP server 的完整 URL，如 http://127.0.0.1:49152/mcp */
  url: string
  /** oxlyc capability token（Bearer 鉴权）。 */
  token: string
  /** Hermes profile 名（默认 oxlyc）。 */
  profile?: string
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
    let text = ''
    try {
      text = fs.readFileSync(configPath, 'utf8')
    } catch {
      text = ''
    }

    // 我们的条目（YAML 二级，缩进两空格；与 Hermes mcp_config 风格一致）。
    const entry = [
      `  ${serverName}:`,
      '    url: "' + safeUrl + '"',
      '    headers:',
      '      Authorization: "Bearer ' + safeToken + '"',
      '    enabled: true',
      '    timeout: 600',
    ].join('\n')

    // Remove our legacy shared name, leaving other MCP servers untouched.
    const migrated = serverName === SERVER_NAME ? text : upsertMcpServerEntry(text, SERVER_NAME, '')
    const local = migratePlatformMcpName(upsertMcpServerEntry(migrated, serverName, entry), serverName)
    const next = withLibtvMcpRegistration(local, safeUrl.replace(/\/mcp$/, '/libtv-mcp'), safeToken, libtvMcpConfigured(), profile)
    atomicWrite(configPath, next)
    return { configPath, installed: true }
  } catch {
    return null
  }
}

function migratePlatformMcpName(text: string, serverName: string): string {
  // Only rename existing opt-ins; do not enable MCP on a platform that disabled it.
  return text.replace(/^(?:platform_toolsets|toolsets|[ \t]+disabled_toolsets):[ \t]*\r?\n(?:(?:[ \t].*|)[\r\n]+)*/gm, (block) =>
    block.replace(/^(\s*-\s*)(?:oxlyc|mcp-oxlyc)(\s*)$/gm, `$1${serverName}$2`))
}

/**
 * 行级 upsert `mcp_servers` 下的二级 key 条目。
 * - 若文件已有 `mcp_servers:` 块 → 在块内删除同名 key 的旧条目，再插入新条目。
 * - 若没有 `mcp_servers:` → 在文件末尾追加空行 + `mcp_servers:` + 条目。
 */
function upsertMcpServerEntry(text: string, key: string, entry: string): string {
  const lines = text.split('\n')
  let mcpServersIndex = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (/^mcp_servers:\s*$/.test(lines[i])) {
      mcpServersIndex = i
      break
    }
  }

  if (mcpServersIndex < 0) {
    const base = text.replace(/\s*$/, '')
    return (base ? base + '\n' : '') + 'mcp_servers:\n' + entry + '\n'
  }

  // 找到 mcp_servers 块结束（下一个非缩进 key 或 EOF）。
  let blockEnd = lines.length
  for (let i = mcpServersIndex + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && lines[i].trim()) {
      blockEnd = i
      break
    }
  }

  const block = lines.slice(mcpServersIndex + 1, blockEnd)
  // 删掉同 key 旧条目：匹配以 `  <key>:` 开头的一整段（到下一个同缩进 key 或块结束）。
  const keyPattern = new RegExp(`^\\s{2}${escapeRegExp(key)}:\\s*$`)
  const filtered: string[] = []
  let skipping = false
  for (const line of block) {
    if (skipping) {
      if (!line.trim()) continue
      // 跳过缩进更深的行（属于旧条目子项）；遇到同级 key 或非缩进行则结束跳过。
      if (/^\S/.test(line) || /^\s{0,1}\S/.test(line)) {
        skipping = false
      } else if (/^\s{3,}\S/.test(line)) {
        continue
      } else if (/^\s{2}\S/.test(line)) {
        skipping = false
      } else {
        skipping = false
      }
      if (skipping) continue
    }
    if (keyPattern.test(line)) {
      skipping = true
      continue
    }
    filtered.push(line)
  }
  while (filtered.length && !filtered[filtered.length - 1].trim()) filtered.pop()

  const newBlock = [...filtered, entry]
  const out = [...lines.slice(0, mcpServersIndex + 1), ...newBlock, ...lines.slice(blockEnd)]
  return out.join('\n').replace(/\n{3,}/g, '\n\n') + '\n'
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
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
    return {
      configPath,
      installed: /^mcp_servers:\s*$/m.test(text) && new RegExp(`^\\s{2}${escapeRegExp(oxlycMcpServerName(profile))}:\\s*$`, 'm').test(text),
    }
  } catch {
    return { configPath, installed: false }
  }
}
