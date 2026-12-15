import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parse } from 'yaml'
import { afterEach, describe, expect, it } from 'vitest'

import { hermesConfigPath, readOxlycMcpInstalled, registerOxlycMcpInHermes, oxlycMcpServerName, prepareHermesMcpProfiles } from './hermesMcpRegistration'
import { ensureRoleApiServerSkillsToolset } from '../ai/hermes/roleProfileConfig'

// Phase 4 工具桥：把 oxlyc MCP HTTP server 注册进 Hermes profile config.yaml（mcp_servers.oxlyc）。
// 验证行级合并：保留 Hermes 已有的其它 mcp_servers，只 upsert 我们自己的 oxlyc 条目；幂等。

const tempDirs: string[] = []

function tempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-mcp-reg-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('hermesMcpRegistration', () => {
  it.each(['mcp_servers: {}', 'mcp_servers: null', '{"mcp_servers":{},"platform_toolsets":{"cli":["oxlyc"]}}'])(
    'registers in a profile written by the official UI: %s', original => {
      const homeDir = tempHome()
      const profile = 'film-director'
      const file = hermesConfigPath(profile, homeDir)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, original)
      const input = { url: 'http://127.0.0.1:5001/mcp', token: 'test', profile, homeDir }
      expect(registerOxlycMcpInHermes(input)?.installed).toBe(true)
      const next = fs.readFileSync(file, 'utf8'), data = parse(next)
      const name = oxlycMcpServerName(profile)
      expect(data.mcp_servers[name]).toMatchObject({ url: input.url, headers: { Authorization: 'Bearer test' } })
      if (data.platform_toolsets) expect(data.platform_toolsets.cli).toEqual([name])
      expect(readOxlycMcpInstalled(profile, homeDir).installed).toBe(true)
      registerOxlycMcpInHermes(input)
      expect(fs.readFileSync(file, 'utf8')).toBe(next)
    })
  it.each([
    { cli: ['file'], expected: ['file'] },
    { cli: ['other'], expected: ['other', 'oxlyc'] },
    { cli: [], expected: [] },
    { cli: "['no_mcp']", expected: "['no_mcp']" },
    { cli: ['terminal', 'no_mcp', 'other'], expected: ['terminal', 'no_mcp', 'other'] },
  ])('connects the official Webapp without changing the other surfaces or implicit MCP servers', ({ cli, expected }) => {
    const homeDir = tempHome()
    const file = hermesConfigPath('oxlyc', homeDir)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify({ mcp_servers: { other: { url: 'https://example.com' } },
      platform_toolsets: { cli, telegram: ['no_mcp'] } }))
    const input = { url: 'http://127.0.0.1:5001/mcp', token: 'test', officialWebapp: true, homeDir }
    expect(registerOxlycMcpInHermes(input)?.installed).toBe(true)
    const next = fs.readFileSync(file, 'utf8')
    expect(parse(next).platform_toolsets).toEqual({ cli: expected, telegram: ['no_mcp'] })
    registerOxlycMcpInHermes(input)
    expect(fs.readFileSync(file, 'utf8')).toBe(next)
  })
  it('keeps unchanged configuration timestamps and the original backup so project preparation stays cached', () => {
    const home = tempHome()
    const options = { url: 'http://127.0.0.1:49152/mcp', token: 'fixture', homeDir: home }
    const first = registerOxlycMcpInHermes(options)!
    const old = new Date('2024-01-01T00:00:00Z')
    fs.utimesSync(first.configPath, old, old)
    fs.writeFileSync(`${first.configPath}.oxlyc-mcp-backup`, 'original backup')
    expect(registerOxlycMcpInHermes(options)?.installed).toBe(true)
    expect(fs.statSync(first.configPath).mtimeMs).toBe(old.getTime())
    expect(fs.readFileSync(`${first.configPath}.oxlyc-mcp-backup`, 'utf8')).toBe('original backup')
  })
  it('prepares existing profiles without changing credentials, disabled flags or unrelated BOTs; is idempotent', () => {
    const root = tempHome()
    const role = path.join(root, 'profiles', 'film-director', 'config.yaml')
    const bot = path.join(root, 'profiles', 'private-bot', 'config.yaml')
    for (const file of [role, bot]) fs.mkdirSync(path.dirname(file), { recursive: true })
    const original = 'platform_toolsets:\n  api_server:\n    - oxlyc\nmcp_servers:\n  oxlyc:\n    url: "http://127.0.0.1:49152/mcp"\n    headers:\n      Authorization: "Bearer test"\n    enabled: false\n  other:\n    enabled: true\nmodel:\n  default: keep\n'
    fs.writeFileSync(role, original)
    fs.writeFileSync(bot, 'model:\n  default: independent\n')
    prepareHermesMcpProfiles(root)
    const expected = original.replaceAll('oxlyc', oxlycMcpServerName('film-director'))
    expect(fs.readFileSync(role, 'utf8')).toBe(expected)
    expect(fs.readFileSync(bot, 'utf8')).toBe('model:\n  default: independent\n')
    prepareHermesMcpProfiles(root)
    expect(fs.readFileSync(role, 'utf8')).toBe(expected)
  })
  it('migrates each role to a distinct MCP connection without removing neighboring servers or other settings', () => {
    const home = tempHome()
    for (const profile of ['cinematographer', 'film-director']) {
      const configPath = hermesConfigPath(profile, home)
      fs.mkdirSync(path.dirname(configPath), { recursive: true })
      fs.writeFileSync(configPath, 'platform_toolsets:\n  api_server:\n    - wiki\n    - oxlyc\n  telegram:\n    - no_mcp\nmcp_servers:\n  oxlyc:\n    url: "http://127.0.0.1:1111/mcp"\n  github:\n    url: "https://example.com/mcp"\nagent:\n  max_turns: 50\n')
      const input = { url: 'http://127.0.0.1:2222/mcp', token: 'test', profile, homeDir: home }
      registerOxlycMcpInHermes(input)
      const text = fs.readFileSync(configPath, 'utf8')
      const name = oxlycMcpServerName(profile)
      expect(text).toContain(`  ${name}:`)
      expect(text).toContain(`    - ${name}`)
      expect(text).not.toMatch(/^ {2}oxlyc:/m)
      expect(text).toContain('  github:\n    url: "https://example.com/mcp"')
      expect(text).toContain('  telegram:\n    - no_mcp')
      expect(text).toContain('agent:\n  max_turns: 50')
      expect(readOxlycMcpInstalled(profile, home).installed).toBe(true)
      registerOxlycMcpInHermes(input)
      expect(fs.readFileSync(configPath, 'utf8')).toBe(text)
      expect(ensureRoleApiServerSkillsToolset(text)).not.toMatch(/^\s*- oxlyc\s*$/m)
    }
    expect(oxlycMcpServerName('cinematographer')).not.toBe(oxlycMcpServerName('film-director'))
  })
  it('hermesConfigPath 按 profile 解析到 ~/.hermes/profiles/<name>/config.yaml', () => {
    const home = tempHome()
    expect(hermesConfigPath('oxlyc', home)).toBe(path.join(home, '.hermes', 'profiles', 'oxlyc', 'config.yaml'))
    expect(hermesConfigPath('default', home)).toBe(path.join(home, '.hermes', 'config.yaml'))
  })

  it('无 config.yaml 时创建 mcp_servers.oxlyc 条目', () => {
    const home = tempHome()
    const result = registerOxlycMcpInHermes({ url: 'http://127.0.0.1:49152/mcp', token: 'secret-token', homeDir: home })
    expect(result).not.toBeNull()
    const text = fs.readFileSync(result!.configPath, 'utf8')
    expect(text).toContain('mcp_servers:')
    expect(text).toContain('  oxlyc:')
    expect(text).toContain('    url: "http://127.0.0.1:49152/mcp"')
    expect(text).toContain('Authorization: "Bearer secret-token"')
    expect(text).toContain('enabled: true')
    expect(readOxlycMcpInstalled('oxlyc', home).installed).toBe(true)
  })

  it('已有 mcp_servers 时保留其它 server，只 upsert oxlyc', () => {
    const home = tempHome()
    const dir = path.join(home, '.hermes', 'profiles', 'oxlyc')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'config.yaml'),
      'model:\n  default: "gpt-4o"\nmcp_servers:\n  github:\n    url: "https://mcp.example.com/mcp"\n    enabled: true\n',
    )
    const result = registerOxlycMcpInHermes({ url: 'http://127.0.0.1:5000/mcp', token: 'tok', homeDir: home })
    const text = fs.readFileSync(result!.configPath, 'utf8')
    expect(text).toContain('github:')
    expect(text).toContain('https://mcp.example.com/mcp')
    expect(text).toContain('  oxlyc:')
    expect(text).toContain('http://127.0.0.1:5000/mcp')
  })

  it('幂等：重复注册只保留一个 oxlyc 条目（替换旧 URL）', () => {
    const home = tempHome()
    registerOxlycMcpInHermes({ url: 'http://127.0.0.1:1111/mcp', token: 'a', homeDir: home })
    registerOxlycMcpInHermes({ url: 'http://127.0.0.1:2222/mcp', token: 'b', homeDir: home })
    const text = fs.readFileSync(hermesConfigPath('oxlyc', home), 'utf8')
    const count = (text.match(/^\s{2}oxlyc:\s*$/gm) || []).length
    expect(count).toBe(1)
    expect(text).toContain('http://127.0.0.1:2222/mcp')
    expect(text).not.toContain('http://127.0.0.1:1111/mcp')
  })

  it('非法 URL 或空 token 返回 null（不写坏配置）', () => {
    const home = tempHome()
    expect(registerOxlycMcpInHermes({ url: 'https://evil.example.com/mcp', token: 't', homeDir: home })).toBeNull()
    expect(registerOxlycMcpInHermes({ url: 'http://127.0.0.1:1/mcp', token: '', homeDir: home })).toBeNull()
    expect(readOxlycMcpInstalled('oxlyc', home).installed).toBe(false)
  })

  it('保留非 mcp_servers 的顶层配置（不破坏 Hermes config 其它部分）', () => {
    const home = tempHome()
    const dir = path.join(home, '.hermes', 'profiles', 'oxlyc')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'config.yaml'),
      'agent:\n  max_turns: 50\nmodel:\n  default: "deepseek"\n',
    )
    registerOxlycMcpInHermes({ url: 'http://127.0.0.1:7777/mcp', token: 'tok', homeDir: home })
    const text = fs.readFileSync(hermesConfigPath('oxlyc', home), 'utf8')
    expect(text).toContain('agent:')
    expect(text).toContain('max_turns: 50')
    expect(text).toContain('model:')
    expect(text).toContain('default: "deepseek"')
    expect(text).toContain('mcp_servers:')
    expect(text).toContain('  oxlyc:')
  })
})
