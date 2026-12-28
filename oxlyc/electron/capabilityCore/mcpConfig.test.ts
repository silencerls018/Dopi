import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let homeDir = ''

vi.mock('electron', () => ({
  app: { getAppPath: () => '/fake/repo', getPath: () => homeDir, isPackaged: false },
}))
vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>()
  return { ...actual, default: { ...actual, homedir: () => homeDir }, homedir: () => homeDir }
})

import { configuredMcpEntry, installMcp, readMcpInfo, uninstallMcp } from './mcpConfig'

const roots: string[] = []
function tempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-mcpcfg-'))
  roots.push(dir)
  return dir
}
function claudeJson(): string {
  return path.join(homeDir, '.claude.json')
}

beforeEach(() => {
  homeDir = tempHome()
})
afterEach(() => {
  for (const r of roots.splice(0)) fs.rmSync(r, { recursive: true, force: true })
})

describe('capabilityCore/mcpConfig', () => {
  it('does not redirect an unknown client to a different configuration', () => {
    const target = installMcp().configPath
    const original = fs.readFileSync(target, 'utf8')
    expect(() => installMcp('typo')).toThrow('无法识别')
    expect(() => uninstallMcp('typo')).toThrow('无法识别')
    expect(fs.readFileSync(target, 'utf8')).toBe(original)
    expect(fs.existsSync(target + '.oxlyc-backup')).toBe(false)
  })

  it('preserves host restrictions when users change their Dopi profile', () => {
    const limits = ['disabled_tools = ["oxlyc_delete_nodes"]', 'enabled = false', 'default_tools_approval_mode = "prompt"']
    const target = installMcp('codex').configPath
    fs.writeFileSync(target, '[mcp_servers.oxlyc]\n' + limits.join('\n'))
    installMcp('codex', { readOnly: true, canvasProfile: false })
    installMcp('codex')
    const updated = fs.readFileSync(target, 'utf8')
    for (const line of limits) expect(updated).toContain(line)
    expect(updated).not.toContain('default_tools_approval_mode = "writes"')
    const manual = '[mcp_servers.oxlyc]\ndisabled_tools = [\n  "oxlyc_delete_nodes"\n]\n'
    fs.writeFileSync(target, manual)
    expect(() => installMcp('codex')).toThrow('无法安全保留')
    expect(fs.readFileSync(target, 'utf8')).toBe(manual)
    fs.writeFileSync(claudeJson(), JSON.stringify({ mcpServers: { oxlyc: { disabled: true } } }))
    installMcp('claude', { readOnly: true, canvasProfile: true })
    expect(JSON.parse(fs.readFileSync(claudeJson(), 'utf8')).mcpServers.oxlyc.disabled).toBe(true)
  })
  const policies = { DOPI_MCP_READ_ONLY: '1', DOPI_MCP_PROFILE: 'canvas' }
  const restored = { command: process.execPath, args: ['/fake/repo'], env: { OXLYC_MCP_STDIO: '1', ...policies } }
  it.each(['claude', 'cursor', 'codex'] as const)('makes %s copy, install, reconnect and explicit policy changes agree', client => {
    const initial = readMcpInfo(null).clients[client]
    expect(initial.installed).toBe(false)
    expect(initial.policy).toEqual({ readOnly: false, canvasProfile: false })
    expect(initial.snippet).toBe(initial.snippets.standard)
    const choices = [
      ['readOnlyCanvas', true, true], ['canvas', false, true], ['readOnly', true, false], ['standard', false, false],
    ] as const
    for (const [name, readOnly, canvasProfile] of choices) {
      const policy = { readOnly, canvasProfile }
      const snippet = initial.snippets[name]
      expect(snippet.includes('DOPI_MCP_READ_ONLY')).toBe(readOnly)
      expect(snippet.includes('DOPI_MCP_PROFILE')).toBe(canvasProfile)
      const result = installMcp(client, policy)
      expect(fs.readFileSync(result.configPath, 'utf8')).toBe(snippet)
      installMcp(client)
      expect(readMcpInfo(null).clients[client]).toMatchObject({ installed: true, policy, snippet })
    }
  })
  it.each([null, true, 'readOnly', [], {}, { readOnly: true }, { readOnly: '1', canvasProfile: false },
    { readOnly: true, canvasProfile: 1 }, { readOnly: false, canvasProfile: false, extra: true }])(
    'rejects malformed IPC policy without touching the original file (%j)', invalid => {
      const target = installMcp('claude', { readOnly: true, canvasProfile: true }).configPath
      const before = fs.readFileSync(target, 'utf8')
      expect(() => installMcp('claude', invalid as never)).toThrow('布尔值')
      expect(fs.readFileSync(target, 'utf8')).toBe(before)
      expect(fs.existsSync(target + '.oxlyc-backup')).toBe(false)
    })
  it.each(['claude', 'cursor'] as const)('preserves only recognized Dopi policies on %s reconnect', client => {
    const file = installMcp(client).configPath
    const previous = JSON.stringify({ theme: 'light', mcpServers: {
      other: { command: 'other', env: { SECRET: 'unrelated' } },
      oxlyc: { command: 'untrusted', args: ['--old'], env: { ...policies, OXLYC_MCP_STDIO: '0', NODE_OPTIONS: 'old' } },
    } })
    fs.writeFileSync(file, previous)
    const result = installMcp(client)
    expect(fs.readFileSync(result.backupPath!, 'utf8')).toBe(previous)
    expect(configuredMcpEntry(client)).toEqual(restored)
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({
      theme: 'light', mcpServers: { other: { command: 'other', env: { SECRET: 'unrelated' } }, oxlyc: restored },
    })
    installMcp(client)
    expect(configuredMcpEntry(client)).toEqual(restored)
  })

  it('never inherits an unsupported policy value', () => {
    const env = { DOPI_MCP_READ_ONLY: 'off', DOPI_MCP_PROFILE: 'unknown' }
    fs.writeFileSync(claudeJson(), JSON.stringify({ mcpServers: { oxlyc: { env } } }))
    installMcp()
    expect(configuredMcpEntry()?.env).toEqual({ OXLYC_MCP_STDIO: '1' })
  })

  it.each(['{', '[]', '{"mcpServers":[]}', '{"mcpServers":{"oxlyc":{"env":"manual"}}}'])(
    'leaves unmergeable JSON untouched (%s)', raw => {
      fs.writeFileSync(claudeJson(), raw)
      const { clients } = readMcpInfo(null)
      expect(clients.claude.configIssue).toBeTruthy()
      expect(clients.claude.snippet).toBe('')
      expect(clients.codex.configIssue).toBeUndefined()
      expect(clients.claude.snippets.standard).toContain('OXLYC_MCP_STDIO')
      expect(() => installMcp()).toThrow('原文件未修改')
      expect(fs.readFileSync(claudeJson(), 'utf8')).toBe(raw)
    })

  it('round-trips inline Codex restrictions, replacing stale launchers without copying unrelated variables', () => {
    const target = installMcp('codex').configPath
    const previous = [
      '[mcp_servers.oxlyc] # Dopi', 'command = "untrusted"', 'args = ["--old"]',
      'env = { OTHER = "commas, braces } and spaces", DOPI_MCP_READ_ONLY = "1", DOPI_MCP_PROFILE = "canvas" } # old',
      '[mcp_servers.other]', 'command = "other"',
    ].join('\r\n')
    fs.writeFileSync(target, previous)
    const result = installMcp('codex')
    expect(fs.readFileSync(result.backupPath!, 'utf8')).toBe(previous)
    expect(configuredMcpEntry('codex')).toEqual(restored)
    const written = fs.readFileSync(target, 'utf8')
    expect(written).toContain('[mcp_servers.other]')
    expect(written).not.toMatch(/OTHER|untrusted|--old/)
    installMcp('codex')
    expect(fs.readFileSync(target, 'utf8')).toBe(written)
  })

  it('does not import policy-looking content from another Codex server or variable', () => {
    const target = installMcp('codex').configPath
    fs.writeFileSync(target, [
      '[mcp_servers.other]', 'env = { DOPI_MCP_READ_ONLY = "1" }',
      '[mcp_servers.oxlyc]', 'env = { OTHER = \'DOPI_MCP_READ_ONLY = "1"\', DOPI_MCP_PROFILE = "canvas" }',
    ].join('\n'))
    installMcp('codex')
    expect(configuredMcpEntry('codex')?.env).toEqual({ OXLYC_MCP_STDIO: '1', DOPI_MCP_PROFILE: 'canvas' })
  })

  it.each([
    '[mcp_servers.oxlyc.env]\nDOPI_MCP_READ_ONLY = "1"',
    '[ mcp_servers . "oxlyc" . env ] # custom\nDOPI_MCP_READ_ONLY = "1"',
    'env.DOPI_MCP_READ_ONLY = "1"',
    'env = {\n DOPI_MCP_READ_ONLY = "1"\n}',
    'env = { DOPI_MCP_READ_ONLY = "1", DOPI_MCP_READ_ONLY = "0" }',
    'env = { DOPI_MCP_READ_ONLY = "1" }\nenv = { DOPI_MCP_PROFILE = "canvas" }',
  ])('refuses ambiguous Codex reconnect before changing the file or backup (%s)', manual => {
    const target = installMcp('codex').configPath
    const previous = '[mcp_servers.oxlyc]\ncommand = "old"\n' + manual
    fs.writeFileSync(target, previous)
    expect(readMcpInfo(null).clients.codex).toMatchObject({ configIssue: 'unsupported', snippet: '' })
    expect(() => installMcp('codex')).toThrow('无法安全合并')
    expect(fs.readFileSync(target, 'utf8')).toBe(previous)
    expect(fs.existsSync(target + '.oxlyc-backup')).toBe(false)
  })

  it('install 合并进已有 mcpServers——保留 cocos-creator，不覆盖整个文件', () => {
    fs.writeFileSync(
      claudeJson(),
      JSON.stringify({ theme: 'dark', mcpServers: { 'cocos-creator': { command: 'x' } } }, null, 2),
    )
    const result = installMcp()
    expect(result.ok).toBe(true)
    expect(result.backupPath).toBeTruthy()
    expect(fs.existsSync(result.backupPath!)).toBe(true)

    const after = JSON.parse(fs.readFileSync(claudeJson(), 'utf8'))
    expect(after.theme).toBe('dark') // 其它字段原样保留
    expect(after.mcpServers['cocos-creator']).toEqual({ command: 'x' }) // 别人的 server 没被动
    // 启动条目 = app 自身二进制 + env OXLYC_MCP_STDIO=1（不再是 node + asar 里的脚本）。
    expect(after.mcpServers.oxlyc.command).toBe(process.execPath)
    expect(after.mcpServers.oxlyc.env.OXLYC_MCP_STDIO).toBe('1')
    expect(after.mcpServers.oxlyc.args[0]).toBe('/fake/repo') // dev（isPackaged=false）下指明 app 路径
  })

  it('install 在 ~/.claude.json 不存在时也能建出来', () => {
    expect(fs.existsSync(claudeJson())).toBe(false)
    const result = installMcp()
    expect(result.ok).toBe(true)
    expect(result.backupPath).toBeNull() // 原文件不存在 → 无备份
    const after = JSON.parse(fs.readFileSync(claudeJson(), 'utf8'))
    expect(after.mcpServers.oxlyc).toBeTruthy()
  })

  it('uninstall 只删 oxlyc，保留 cocos-creator', () => {
    fs.writeFileSync(claudeJson(), JSON.stringify({ mcpServers: { 'cocos-creator': { command: 'x' } } }))
    installMcp()
    uninstallMcp()
    const after = JSON.parse(fs.readFileSync(claudeJson(), 'utf8'))
    expect(after.mcpServers.oxlyc).toBeUndefined()
    expect(after.mcpServers['cocos-creator']).toEqual({ command: 'x' })
  })

  it('readMcpInfo 反映 installed 状态 + 给出可复制片段', () => {
    expect(readMcpInfo(0).clients.claude.installed).toBe(false)
    installMcp()
    const info = readMcpInfo(17371)
    expect(info.clients.claude.installed).toBe(true)
    expect(info.rpcRunning).toBe(true)
    expect(info.clients.claude.snippet).toContain('"oxlyc"')
    expect(info.clients.claude.snippet).toContain('OXLYC_MCP_STDIO')
  })

  it('codex：install 写 TOML [mcp_servers.oxlyc]，保留已有表；uninstall 只删本块', () => {
    const codexPath = path.join(homeDir, '.codex', 'config.toml')
    fs.mkdirSync(path.dirname(codexPath), { recursive: true })
    fs.writeFileSync(codexPath, '[mcp_servers.other]\ncommand = "x"\n')
    installMcp('codex')
    let text = fs.readFileSync(codexPath, 'utf8')
    expect(text).toContain('[mcp_servers.oxlyc]')
    expect(text).toContain('env = { OXLYC_MCP_STDIO = "1" }')
    expect(text).toContain('[mcp_servers.other]') // 别人的块没被动
    expect(readMcpInfo(0).clients.codex.installed).toBe(true)
    uninstallMcp('codex')
    text = fs.readFileSync(codexPath, 'utf8')
    expect(text).not.toContain('[mcp_servers.oxlyc]')
    expect(text).toContain('[mcp_servers.other]')
    expect(readMcpInfo(0).clients.codex.installed).toBe(false)
  })

  // Codex 的三个默认值对 oxlyc 都不成立，漏写任何一个 = 一种「看着接上了其实用不了」：
  // startup 10s 兜不住 Electron 冷启（server 被静默丢弃）｜tool 60s 兜不住真出视频（发消息没反应）｜
  // approval 不写则连「列一下项目」都要人点一次同意。删掉其中任何一行这条测试必红。
  it('codex：必须写足 startup/tool 超时与审批模式（缺任一都会让接入形同虚设）', () => {
    const codexPath = path.join(homeDir, '.codex', 'config.toml')
    installMcp('codex')
    const text = fs.readFileSync(codexPath, 'utf8')
    expect(Number(text.match(/^startup_timeout_sec = (\d+)$/m)![1])).toBeGreaterThan(10)
    expect(Number(text.match(/^tool_timeout_sec = (\d+)$/m)![1])).toBeGreaterThan(60)
    // "writes" = 只对没标 readOnlyHint 的工具弹确认 → 花钱的 oxlyc_generate 仍每次问，不可改成 "auto"。
    expect(text).toContain('default_tools_approval_mode = "writes"')
  })

  it('cursor：install 写 ~/.cursor/mcp.json 的 mcpServers.oxlyc（目录/文件自动建），互不影响 claude', () => {
    const cursorPath = path.join(homeDir, '.cursor', 'mcp.json')
    expect(fs.existsSync(cursorPath)).toBe(false)
    installMcp('cursor')
    const after = JSON.parse(fs.readFileSync(cursorPath, 'utf8'))
    expect(after.mcpServers.oxlyc.command).toBe(process.execPath)
    expect(after.mcpServers.oxlyc.env.OXLYC_MCP_STDIO).toBe('1')
    expect(readMcpInfo(0).clients.cursor.installed).toBe(true)
    expect(readMcpInfo(0).clients.claude.installed).toBe(false) // 各客户端独立
  })
})
