import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  hermesActiveProfile,
  hermesConfigPath,
  hermesProfileHome,
  hermesRoot,
  ensureMainProfile,
  ensureGatewayListenerKey,
  DEFAULT_MAIN_PROFILE,
} from './hermesHome'

// 核心修复验证：oxlyc 的 Hermes 路径解析必须尊重 HERMES_HOME 与 OXLYC_HERMES_PROFILE，
// 否则主 Profile 会被写到 ~/.hermes/profiles/<x> 而网关去读 HERMES_HOME/profiles/<x>，
// 导致 `Profile '<x>' does not exist`（Hermes sidecar exit code 1）。

const savedEnv: Record<string, string | undefined> = {}
const tmpRoots: string[] = []

function tempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes-home-'))
  tmpRoots.push(dir)
  return dir
}

beforeEach(() => {
  savedEnv.HERMES_HOME = process.env.HERMES_HOME
  savedEnv.OXLYC_HERMES_PROFILE = process.env.OXLYC_HERMES_PROFILE
})

afterEach(() => {
  if (savedEnv.HERMES_HOME === undefined) delete process.env.HERMES_HOME
  else process.env.HERMES_HOME = savedEnv.HERMES_HOME
  if (savedEnv.OXLYC_HERMES_PROFILE === undefined) delete process.env.OXLYC_HERMES_PROFILE
  else process.env.OXLYC_HERMES_PROFILE = savedEnv.OXLYC_HERMES_PROFILE
  for (const dir of tmpRoots.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('hermesHome', () => {
  it('provisions a separate root listener credential without copying role secrets or changing config', () => {
    const root = tempHome()
    const env = { HERMES_HOME: root }
    const roleHome = ensureMainProfile(root, 'oxlyc', env)
    fs.appendFileSync(path.join(roleHome, '.env'), 'OPENAI_API_KEY=role-only\n')
    const config = 'model:\n  default: root-model\n'
    fs.writeFileSync(path.join(root, 'config.yaml'), config)
    ensureGatewayListenerKey(root)
    const before = fs.readFileSync(path.join(root, '.env'), 'utf8')
    expect(before).toMatch(/^API_SERVER_KEY=[A-Za-z0-9_-]{32}\n$/)
    expect(fs.readFileSync(path.join(roleHome, '.env'), 'utf8')).not.toContain(before.trim())
    expect(fs.readFileSync(path.join(root, 'config.yaml'), 'utf8')).toBe(config)
    ensureGatewayListenerKey(root)
    expect(fs.readFileSync(path.join(root, '.env'), 'utf8')).toBe(before)
  })

  it('preserves existing quoted credentials and rejects invalid keys without overwriting them', () => {
    const root = tempHome()
    const file = path.join(root, '.env')
    const existing = '# keep formatting\n\nexport API_SERVER_KEY="existing-local-secret-123"\n'
    fs.writeFileSync(file, existing)
    ensureGatewayListenerKey(root)
    expect(fs.readFileSync(file, 'utf8')).toBe(existing)
    fs.writeFileSync(file, 'API_SERVER_KEY=short\n')
    expect(() => ensureGatewayListenerKey(root)).toThrow('无效')
    expect(fs.readFileSync(file, 'utf8')).toBe('API_SERVER_KEY=short\n')
  })

  it('尊重 HERMES_HOME：根目录与 Profile 目录都落在 HERMES_HOME 下', () => {
    const home = tempHome()
    const hermesHome = path.join(home, '.runtime', 'hermes-home')
    process.env.HERMES_HOME = hermesHome
    process.env.OXLYC_HERMES_PROFILE = 'oxlyc-production'

    expect(hermesRoot(home)).toBe(hermesHome)
    expect(hermesActiveProfile()).toBe('oxlyc-production')
    expect(hermesProfileHome('oxlyc-production', home)).toBe(path.join(hermesHome, 'profiles', 'oxlyc-production'))
    expect(hermesProfileHome('director', home)).toBe(path.join(hermesHome, 'profiles', 'director'))
    expect(hermesConfigPath('oxlyc-production', home)).toBe(
      path.join(hermesHome, 'profiles', 'oxlyc-production', 'config.yaml'),
    )
  })

  it('未设 OXLYC_HERMES_PROFILE 时活动 Profile 回退为 oxlyc', () => {
    delete process.env.OXLYC_HERMES_PROFILE
    expect(hermesActiveProfile()).toBe(DEFAULT_MAIN_PROFILE)
  })

  it('HERMES_HOME 未设时回退到平台原生目录（镜像 get_default_hermes_root）', () => {
    delete process.env.HERMES_HOME
    const home = tempHome()
    // Windows 原生目录是 %LOCALAPPDATA%\hermes，POSIX 是 ~/.hermes——
    // 此前 oxlyc 在 Windows 上也回退 ~/.hermes，Hermes 实际读的是 LOCALAPPDATA。
    const expected = process.platform === 'win32'
      ? path.join((process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')), 'hermes')
      : path.join(home, '.hermes')
    expect(hermesRoot(home)).toBe(expected)
    expect(hermesProfileHome('director', home)).toBe(path.join(expected, 'profiles', 'director'))
  })

  it('HERMES_HOME 指向 profiles 子目录时根目录回溯到祖父（profile 模式分支）', () => {
    const home = tempHome()
    const root = path.join(home, 'custom-root')
    process.env.HERMES_HOME = path.join(root, 'profiles', 'coder')
    try {
      expect(hermesRoot(home)).toBe(root)
    } finally {
      delete process.env.HERMES_HOME
    }
  })

  it('ensureMainProfile 自举主 Profile 目录骨架/config/.env/SOUL/持久记忆（修复 does not exist）', () => {
    const home = tempHome()
    const hermesHome = path.join(home, '.runtime', 'hermes-home')
    process.env.HERMES_HOME = hermesHome
    process.env.OXLYC_HERMES_PROFILE = 'oxlyc-production'

    const mainHome = ensureMainProfile(home)
    expect(mainHome).toBe(path.join(hermesHome, 'profiles', 'oxlyc-production'))

    // 目录骨架
    for (const dir of ['memories', 'sessions', 'skills', 'logs', 'plans', 'workspace', 'cron', 'home']) {
      expect(fs.existsSync(path.join(mainHome, dir))).toBe(true)
    }
    // config.yaml / SOUL.md / .env（含 API_SERVER_KEY）
    expect(fs.existsSync(path.join(mainHome, 'config.yaml'))).toBe(true)
    expect(fs.existsSync(path.join(mainHome, 'SOUL.md'))).toBe(true)
    expect(fs.existsSync(path.join(mainHome, 'memories', 'MEMORY.md'))).toBe(true)
    expect(fs.existsSync(path.join(mainHome, 'memories', 'USER.md'))).toBe(true)
    const config = fs.readFileSync(path.join(mainHome, 'config.yaml'), 'utf8')
    expect(config).toMatch(/^memory:\s*$/m)
    expect(config).toMatch(/^\s{2}memory_enabled: true\s*$/m)
    expect(config).toMatch(/^\s{2}user_profile_enabled: true\s*$/m)
    expect(config).not.toContain('platform_toolsets:')
    const envText = fs.readFileSync(path.join(mainHome, '.env'), 'utf8')
    expect(envText).toContain('API_SERVER_KEY=')
  })

  it('ensureMainProfile 幂等且不覆盖已有 .env key', () => {
    const home = tempHome()
    const hermesHome = path.join(home, '.runtime', 'hermes-home')
    process.env.HERMES_HOME = hermesHome
    process.env.OXLYC_HERMES_PROFILE = 'oxlyc-production'

    ensureMainProfile(home)
    const envPath = path.join(hermesHome, 'profiles', 'oxlyc-production', '.env')
    const before = fs.readFileSync(envPath, 'utf8')
    const key = before.split('\n').find((l) => l.startsWith('API_SERVER_KEY='))!
    ensureMainProfile(home)
    const after = fs.readFileSync(envPath, 'utf8')
    expect(after).toContain(key)
    const count = (after.match(/API_SERVER_KEY=/g) || []).length
    expect(count).toBe(1)
    const configPath = path.join(hermesHome, 'profiles', 'oxlyc-production', 'config.yaml')
    const configOnce = fs.readFileSync(configPath, 'utf8')
    ensureMainProfile(home)
    expect(fs.readFileSync(configPath, 'utf8')).toBe(configOnce)
  })

  it('ensureMainProfile 不覆盖已有 MEMORY.md 与 USER.md', () => {
    const home = tempHome()
    const hermesHome = path.join(home, '.runtime', 'hermes-home')
    process.env.HERMES_HOME = hermesHome
    process.env.OXLYC_HERMES_PROFILE = 'oxlyc-production'
    const mainHome = path.join(hermesHome, 'profiles', 'oxlyc-production')
    const memories = path.join(mainHome, 'memories')
    fs.mkdirSync(memories, { recursive: true })
    fs.writeFileSync(path.join(memories, 'MEMORY.md'), '主角色经验', 'utf8')
    fs.writeFileSync(path.join(memories, 'USER.md'), '用户画像', 'utf8')

    ensureMainProfile(home)

    expect(fs.readFileSync(path.join(memories, 'MEMORY.md'), 'utf8')).toBe('主角色经验')
    expect(fs.readFileSync(path.join(memories, 'USER.md'), 'utf8')).toBe('用户画像')
  })
})
