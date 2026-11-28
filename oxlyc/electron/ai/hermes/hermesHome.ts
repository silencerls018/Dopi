import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { app } from 'electron'
import { ensureApiServerMemoryToolset, ensurePersistentMemoryEnabled } from './roleProfileConfig'
import { ensureMemoryFiles } from './roleProfileContent'
import { migrateProfileModelConfig } from './modelRuntimeConfig'
import { ensureCrewDispatcherConfig } from './crewDispatcherConfig'

/**
 * 集中式的 Hermes 根目录 / Profile 路径解析（与 Hermes 自身的解析规则对齐）。
 *
 * 此前 oxlyc 多处硬编码 `~/.hermes/profiles/<name>` 和固定主 Profile `oxlyc`，
 * 而 Hermes 实际会尊重两个环境变量：
 *   - `HERMES_HOME`：Hermes 根目录（启动脚本设成 `<包根>/.runtime/hermes-home`）。
 *   - `OXLYC_HERMES_PROFILE`：oxlyc 拉起的活动（主）Profile 名（启动脚本设成 `oxlyc`）。
 *
 * 若 oxlyc 不跟着读这两个变量，就会把角色 Profile / 主 Profile 写到
 * `~/.hermes/profiles/...`，而 Hermes 网关却去读 `HERMES_HOME/profiles/...`，
 * 结果就是 `Profile '<name>' does not exist`（主 Profile 从未被创建，
 * 且写进去的角色 Profile 也找不到）。
 *
 * 规则镜像 Hermes 的 `get_default_hermes_root()`（hermes_constants.py:183，四条分支，
 * 契约见 hermesContract.test.ts——升级 Hermes 时该测试会与真实实现对答案）：
 *   - 无 `HERMES_HOME` → 平台原生目录（`~/.hermes` POSIX / `%LOCALAPPDATA%\hermes` Windows）；
 *   - `HERMES_HOME` 在原生目录之下 → 原生目录；
 *   - 自定义部署下 `<root>/profiles/<name>` → 祖父目录；
 *   - 其余 → `HERMES_HOME` 本身。
 * Profile 目录 = 根目录 `profiles/<name>`；`default` 特例 = 根目录本身。
 */

const SAFE_PROFILE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/

/** 主 Profile 的默认名（无 OXLYC_HERMES_PROFILE 时的回退）。 */
export const DEFAULT_MAIN_PROFILE = 'oxlyc'

/**
 * 平台原生 Hermes 根目录（`hermes_constants._get_platform_default_hermes_home` 的镜像）：
 * Windows 为 `%LOCALAPPDATA%\hermes`（无该环境变量时回退 `~/AppData/Local/hermes`），
 * POSIX 为 `~/.hermes`。
 */
function hermesNativeHome(homeDir = os.homedir(), env: NodeJS.ProcessEnv = process.env): string {
  if (process.platform === 'win32') {
    const localAppData = (env.LOCALAPPDATA || '').trim()
    return path.join(localAppData || path.join(homeDir, 'AppData', 'Local'), 'hermes')
  }
  return path.join(homeDir, '.hermes')
}

function isPathUnder(child: string, parent: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child))
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))
}

/**
 * Hermes 根目录（`hermes_constants.get_default_hermes_root` 的镜像，见 hermesContract.test）。
 * 四条规则：无 HERMES_HOME → 平台原生目录；HERMES_HOME 在原生目录之下 → 原生目录；
 * 自定义部署下 `<root>/profiles/<name>` → 祖父目录；其余 → HERMES_HOME 本身。
 */
export function hermesRoot(homeDir = os.homedir(), env: NodeJS.ProcessEnv = process.env): string {
  const envHome = (env.HERMES_HOME || '').trim()
  const nativeHome = hermesNativeHome(homeDir, env)
  if (!envHome) return nativeHome
  const envPath = path.resolve(envHome)
  if (isPathUnder(envPath, nativeHome)) return nativeHome
  if (path.basename(path.dirname(envPath)) === 'profiles') return path.dirname(path.dirname(envPath))
  return envPath
}

/** 活动（主）Profile 名：OXLYC_HERMES_PROFILE，缺省为 oxlyc。 */
export function hermesActiveProfile(): string {
  const profile = (process.env.OXLYC_HERMES_PROFILE || DEFAULT_MAIN_PROFILE).trim()
  return SAFE_PROFILE_RE.test(profile) ? profile : DEFAULT_MAIN_PROFILE
}

/** 解析某个 Profile 的 HERMES_HOME 目录。 */
export function hermesProfileHome(profile = DEFAULT_MAIN_PROFILE, homeDir = os.homedir(), env: NodeJS.ProcessEnv = process.env): string {
  const safe = SAFE_PROFILE_RE.test(profile) ? profile : DEFAULT_MAIN_PROFILE
  const root = hermesRoot(homeDir, env)
  return safe === 'default' ? root : path.join(root, 'profiles', safe)
}

/** Profile 的 config.yaml 路径。 */
export function hermesConfigPath(profile = DEFAULT_MAIN_PROFILE, homeDir = os.homedir()): string {
  return path.join(hermesProfileHome(profile, homeDir), 'config.yaml')
}

const PROFILE_DIRS = ['memories', 'sessions', 'skills', 'logs', 'plans', 'workspace', 'cron', 'home']

/** 创建 Profile 目录骨架（幂等）。 */
export function ensureProfileDirs(home: string): void {
  fs.mkdirSync(home, { recursive: true })
  for (const dir of PROFILE_DIRS) {
    fs.mkdirSync(path.join(home, dir), { recursive: true })
  }
}

/** 幂等合并 .env：只写入缺失的 key，不覆盖已有值。 */
function upsertEnv(home: string, entries: Record<string, string>): void {
  const file = path.join(home, '.env')
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    text = ''
  }
  const lines = text.split('\n').filter((line) => line.trim())
  const existingKeys = new Set(lines.map((line) => line.split('=')[0].trim()).filter(Boolean))
  const additions: string[] = []
  for (const [key, value] of Object.entries(entries)) {
    if (existingKeys.has(key)) continue
    additions.push(`${key}=${value}`)
  }
  if (!additions.length) return
  const next = [...lines, ...additions].join('\n') + '\n'
  const tmp = `${file}.oxlyc-tmp`
  fs.writeFileSync(tmp, next, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
}

/**
 * 自举主 Profile（活动 Profile）：确保目录骨架、config.yaml、.env、SOUL.md 就位。
 * 这是修复 `Profile '<name>' does not exist` 的关键——此前主 Profile 从未被创建，
 * 而 Hermes 网关启动时对不存在的 Profile 直接退出（exit code 1）。
 *
 * 返回主 Profile 的 HERMES_HOME 目录。
 */
export function ensureMainProfile(homeDir = os.homedir(), profile?: string, env: NodeJS.ProcessEnv = process.env): string {
  const name = profile && SAFE_PROFILE_RE.test(profile) ? profile : hermesActiveProfile()
  const home = hermesProfileHome(name, homeDir, env)
  ensureProfileDirs(home)

  // config.yaml 骨架：无则建最小文件，供网关读默认配置（幂等）。
  const configPath = path.join(home, 'config.yaml')
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(configPath, 'model:\n  default: ""\n', 'utf8')
  }
  const config = fs.readFileSync(configPath, 'utf8')
  const memoryConfig = ensureCrewDispatcherConfig(ensurePersistentMemoryEnabled(ensureApiServerMemoryToolset(migrateProfileModelConfig(config))))
  if (memoryConfig !== config) {
    fs.writeFileSync(`${configPath}.oxlyc-tmp`, memoryConfig, 'utf8')
    fs.renameSync(`${configPath}.oxlyc-tmp`, configPath)
  }
  ensureMemoryFiles(home)

  // First creation and explicit restoration share the shipped persona source.
  const soulPath = path.join(home, 'SOUL.md')
  if (!fs.existsSync(soulPath)) {
    const template = fs.readFileSync(path.join(app.getAppPath(), 'resources', 'bot-personas', 'oxlyc.md'), 'utf8')
    fs.writeFileSync(soulPath, template.replace(/^# oxlyc\b/, `# ${name}`), 'utf8')
  }

  // .env 确保有 API_SERVER_KEY（Hermes multiplex 下每个 named profile 需要独立 key，fail-closed）。
  upsertEnv(home, { API_SERVER_KEY: cryptoRandom() })

  return home
}

/** Hermes 0.21.6 loads the multiplex listener from the root secret scope.
 * Provision only its local API credential; never copy a role's model secrets or config. */
export function ensureGatewayListenerKey(root: string): void {
  fs.mkdirSync(root, { recursive: true })
  const file = path.join(root, '.env')
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const existing = text.match(/^\s*(?:export\s+)?API_SERVER_KEY\s*=\s*(.*)$/mu)
  if (!existing) {
    const next = `${text}${text && !text.endsWith('\n') ? '\n' : ''}API_SERVER_KEY=${cryptoRandom()}\n`
    fs.writeFileSync(`${file}.oxlyc-tmp`, next, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(`${file}.oxlyc-tmp`, file)
    text = next
  }
  const value = text.match(/^\s*(?:export\s+)?API_SERVER_KEY\s*=\s*(.*)$/mu)?.[1]?.trim().replace(/^(["'])(.*)\1$/u, '$2')
  if (!value || value.length < 16) {
    throw new Error('Hermes 根配置的本地 API_SERVER_KEY 无效；请修复后再更新。现有配置未被覆盖。')
  }
}

function cryptoRandom(): string {
  return crypto.randomBytes(24).toString('base64url')
}
