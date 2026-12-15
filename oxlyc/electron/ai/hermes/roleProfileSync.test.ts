import { parse } from 'yaml'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ensureRoleProfile,
  ensureAllRoleProfiles,
  deleteRoleProfile,
  profileNameForRole,
  roleProfileHome,
  roleConfigPath,
  roleWikiHome,
  roleWikiRoot,
  ensureRoleProfileApiKey,
  setRoleProfileSyncDirResolverForTests,
  configureA2aForRoleProfiles,
  copyDirectorApiRuntimeToCrewProfiles,
  syncGeneralApiRuntimeToMainProfile,
  syncApiRuntimeToProfile,
} from './roleProfileSync'
import { listProjectRoleProfiles, setRoleProfileDirResolverForTests } from '../../roles/roleProfileStore'
import { writeCollaborationSettings } from '../../settings/collaborationSettings'
import { addRoleKnowledge, setRoleKnowledgeDirResolverForTests } from '../../memory/roleKnowledge'

// 用 vi.mock 整体替换 lockfile / security 模块，让 roleProfileSync 的具名导入
// readMcpPort / readToken 也命中 mock（ESM 下对模块命名空间 spyOn 不会传导到已绑定的具名导入）。
// 默认提供「固定端口 + 固定 token」的稳定端点，模拟 oxlyc MCP server 已配置。
const mockMcp = { port: 49152 as number | null, token: 'secret-token' as string | null }
vi.mock('../../capabilityCore/lockfile', () => ({
  readMcpPort: () => mockMcp.port,
  writeMcpPort: () => undefined,
  readLiveInstance: () => null,
  writeInstanceAdvertisement: () => undefined,
  clearInstanceAdvertisement: () => undefined,
  readInstanceAdvertisement: () => null,
}))
vi.mock('../../capabilityCore/security', () => ({
  readToken: () => mockMcp.token,
  ensureToken: () => mockMcp.token || '',
  capabilityCoreDir: () => '/tmp/oxlyc-capability-core',
}))

let tmpRoot: string
let homeDir: string

function makeProjectDir(projectId: string): string {
  const root = path.join(tmpRoot, 'projects', projectId)
  // Hermes 为角色唯一真身：SOUL/skill 直接落在对应 Hermes Profile。
  for (const roleId of ['film-director', 'screenwriter', 'custom-abc']) {
    fs.mkdirSync(path.join(homeDir, 'profiles', roleId, 'skills'), { recursive: true })
  }
  fs.writeFileSync(path.join(homeDir, 'profiles', 'film-director', 'SOUL.md'), '# 导演 Soul\n\n你是当前影视项目的导演。\n')
  fs.mkdirSync(path.join(homeDir, 'profiles', 'film-director', 'skills', 'oxlyc-roles', 'director-skill'), { recursive: true })
  fs.writeFileSync(
    path.join(homeDir, 'profiles', 'film-director', 'skills', 'oxlyc-roles', 'director-skill', 'SKILL.md'),
    '# 导演技能\n',
  )
  fs.mkdirSync(path.join(root, '.oxlyc', 'roles'), { recursive: true })
  fs.writeFileSync(
    path.join(root, '.oxlyc', 'roles', 'index.json'),
    JSON.stringify({
      version: 1,
      roles: [{ id: 'custom-abc', name: '选角导演', department: '导演组', description: '负责选角', avatarText: '选', builtIn: false }],
      disabledBuiltins: [],
    }),
  )
  return root
}

beforeEach(() => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-profile-sync-'))
  homeDir = path.join(tmpRoot, 'hermes-home')
  fs.mkdirSync(homeDir, { recursive: true })
  process.env.HERMES_HOME = homeDir
  process.env.OXLYC_SETTINGS_DIR = path.join(tmpRoot, 'settings')
  // 让 roleProfileStore 的 projectDirResolver 指向测试项目目录
  const resolveProject = (projectId: string) => {
    const dir = path.join(tmpRoot, 'projects', projectId)
    return fs.existsSync(dir) ? dir : null
  }
  setRoleProfileDirResolverForTests(resolveProject)
  setRoleProfileSyncDirResolverForTests(resolveProject)
  setRoleKnowledgeDirResolverForTests(resolveProject)
  mockMcp.port = 49152
  mockMcp.token = 'secret-token'
})

afterEach(() => {
  delete process.env.HERMES_HOME
  delete process.env.OXLYC_SETTINGS_DIR
  delete process.env.OXLYC_HERMES_SOURCE_DIR
  fs.rmSync(tmpRoot, { recursive: true, force: true })
  vi.restoreAllMocks()
})

describe('roleProfileSync', () => {
  it('preserves an offline explicit model instead of failing role sync or applying another runtime', () => {
    const home = path.join(homeDir, 'profiles', 'offline-test');
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, 'config.yaml'), 'model:\n  default: saved-model\n');
    fs.writeFileSync(path.join(home, '.env'), 'UNRELATED=keep\n');
    fs.writeFileSync(path.join(home, 'state.db'), 'existing chats');
    fs.writeFileSync(path.join(home, '.oxlyc-bot-model-selection.json'), JSON.stringify({version:1,vendorKey:'offline',modelKey:'saved-model',selectionId:'saved-choice'}));
    const names = fs.readdirSync(home);
    const before = names.map(name => fs.readFileSync(path.join(home,name),'utf8'));
    expect(() => syncApiRuntimeToProfile({model:'other-model',provider:'custom',baseUrl:'https://other.example/v1',apiKey:'fixture'},home)).not.toThrow();
    expect(names.map(name => fs.readFileSync(path.join(home,name),'utf8'))).toEqual(before);
  })
  it('profileNameForRole normalizes role ids', () => {
    expect(profileNameForRole('director')).toBe('film-director')
    expect(profileNameForRole('Custom Director!')).toBe('custom-director')
    // 自定义角色 ID 由 saveCustomRole 生成，必为 ASCII slug + 随机后缀
    expect(profileNameForRole('custom-abc-1a2b3c')).toBe('custom-abc-1a2b3c')
  })

  it('roleProfileHome points at HERMES_HOME/profiles/<role>', () => {
    // HERMES_HOME 已设为 homeDir，Hermes 根就是 homeDir（不再追加 .hermes）。
    expect(roleProfileHome('director', homeDir)).toBe(path.join(homeDir, 'profiles', 'film-director'))
  })

  it('roleWikiHome points at the role folder inside the shared knowledge base', () => {
    expect(roleWikiRoot(homeDir)).toBe(path.join(homeDir, 'wiki'))
    expect(roleWikiHome('director', homeDir)).toBe(path.join(homeDir, 'wiki', 'roles', 'film-director'))
  })

  it('ensureRoleProfile creates profile dirs, SOUL.md, persistent memory, and API key', async () => {
    const projectId = 'proj-1'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    const result = await ensureRoleProfile(projectId, role, { homeDir })
    expect(result).not.toBeNull()
    expect(result!.created).toBe(true)
    expect(result!.profile).toBe('film-director')

    const home = roleProfileHome('director', homeDir)
    expect(fs.existsSync(path.join(home, 'SOUL.md'))).toBe(true)
    expect(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8')).toContain('导演')
    // profile 目录骨架
    for (const dir of ['memories', 'sessions', 'skills', 'logs', 'workspace']) {
      expect(fs.existsSync(path.join(home, dir))).toBe(true)
    }
    expect(fs.existsSync(path.join(home, 'memories', 'MEMORY.md'))).toBe(true)
    expect(fs.existsSync(path.join(home, 'memories', 'USER.md'))).toBe(true)
    const config = fs.readFileSync(path.join(home, 'config.yaml'), 'utf8')
    expect(config).toMatch(/^memory:\s*$/m)
    expect(config).toMatch(/^\s{2}memory_enabled: true\s*$/m)
    expect(config).toMatch(/^\s{2}user_profile_enabled: true\s*$/m)
    expect(config).toMatch(/^\s{4}- memory\s*$/m)
    // .env 有 API_SERVER_KEY
    expect(ensureRoleProfileApiKey('director', homeDir).length).toBeGreaterThanOrEqual(16)
  })

  it('ensureRoleProfile enables skills, memory, and read-only Wiki while stripping leftover a2a', async () => {
    const projectId = 'proj-a2a-role'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    const configPath = roleConfigPath('director', homeDir)
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    fs.writeFileSync(configPath, 'platform_toolsets:\n  api_server:\n    - a2a\n    - skills\n', 'utf8')
    await ensureRoleProfile(projectId, role, { homeDir })

    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).toMatch(/^\s{4}- skills\s*$/m)
    expect(config).toMatch(/^\s{4}- memory\s*$/m)
    expect(config).toMatch(/^\s{4}- wiki\s*$/m)
    expect(config).toMatch(/^\s{4}- oxlyc-role-wiki\s*$/m)
    expect(config).not.toMatch(/^\s{4}- oxlyc-project-board\s*$/m)
    expect(fs.existsSync(path.join(roleProfileHome('director', homeDir), 'plugins', 'oxlyc-project-board', '__init__.py'))).toBe(false)
    expect(fs.existsSync(path.join(roleProfileHome('director', homeDir), 'plugins', 'oxlyc-role-wiki', '__init__.py'))).toBe(true)
    expect(config).not.toMatch(/^\s{4}- a2a\s*$/m)
    await ensureRoleProfile(projectId, role, { homeDir })
    const config2 = fs.readFileSync(configPath, 'utf8')
    expect((config2.match(/^\s{4}- a2a\s*$/gm) || []).length).toBe(0)
    expect((config2.match(/^\s{4}- skills\s*$/gm) || []).length).toBe(1)
    expect((config2.match(/^\s{4}- memory\s*$/gm) || []).length).toBe(1)
    expect((config2.match(/^\s{4}- wiki\s*$/gm) || []).length).toBe(1)
    expect((config2.match(/^\s{4}- oxlyc-role-wiki\s*$/gm) || []).length).toBe(1)
  })

  it('exposes session_search only while the user setting is enabled', async () => {
    const projectId = 'proj-session-search'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    const configPath = roleConfigPath('director', homeDir)

    await ensureRoleProfile(projectId, role, { homeDir })
    expect(fs.readFileSync(configPath, 'utf8')).not.toMatch(/^\s{4}- session_search\s*$/m)

    writeCollaborationSettings({ a2aEnabled: false, sessionSearchEnabled: true })
    await ensureRoleProfile(projectId, role, { homeDir })
    expect(fs.readFileSync(configPath, 'utf8')).toMatch(/^\s{4}- session_search\s*$/m)

    writeCollaborationSettings({ a2aEnabled: false, sessionSearchEnabled: false })
    await ensureRoleProfile(projectId, role, { homeDir })
    expect(fs.readFileSync(configPath, 'utf8')).not.toMatch(/^\s{4}- session_search\s*$/m)
  })

  it('ensureRoleProfile preserves existing MEMORY.md and USER.md content', async () => {
    const projectId = 'proj-memory-preserve'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    const home = roleProfileHome('director', homeDir)
    const memories = path.join(home, 'memories')
    fs.mkdirSync(memories, { recursive: true })
    fs.writeFileSync(path.join(memories, 'MEMORY.md'), '已验证的工作经验', 'utf8')
    fs.writeFileSync(path.join(memories, 'USER.md'), '用户偏好简洁汇报', 'utf8')

    await ensureRoleProfile(projectId, role, { homeDir })

    expect(fs.readFileSync(path.join(memories, 'MEMORY.md'), 'utf8')).toBe('已验证的工作经验')
    expect(fs.readFileSync(path.join(memories, 'USER.md'), 'utf8')).toBe('用户偏好简洁汇报')
  })

  it('keeps project facts and project-specific role knowledge out of the global profile files', async () => {
    const projectId = 'proj-memory-boundary'
    const projectRoot = makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    fs.writeFileSync(path.join(projectRoot, '.oxlyc', 'memory.json'), JSON.stringify({
      facts: [{ id: 'node:hero', text: '角色「林夏」：短发、黑色风衣', kind: 'character', origin: 'auto', sourceSeqs: [1], pinned: false, updatedAt: new Date().toISOString() }],
      lastDistilledSeq: 1,
      tombstones: {},
    }))
    addRoleKnowledge(projectId, 'director', '调度群像场面时先明确每个人的场景目标。')

    const result = await ensureRoleProfile(projectId, role, { homeDir })
    expect(result).not.toBeNull()
    const memory = fs.readFileSync(path.join(roleProfileHome('director', homeDir), 'memories', 'MEMORY.md'), 'utf8')
    expect(memory).toBe('')
    expect(fs.existsSync(path.join(result!.wiki, 'concepts', 'knowledge-1.md'))).toBe(false)
  })

  it('preserves imported Hermes Wiki pages and their maintained index verbatim', async () => {
    const projectId = 'proj-wiki-import-index'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    const roleWiki = path.join(homeDir, 'wiki', 'roles', 'film-director')
    const conceptsDir = path.join(roleWiki, 'concepts')
    fs.mkdirSync(conceptsDir, { recursive: true })
    fs.writeFileSync(
      path.join(conceptsDir, 'dramatic-rhythm.md'),
      '---\ntitle: 戏剧节奏\ncreated: 2026-09-01\nupdated: 2026-09-01\ntype: concept\ntags: [directing]\n---\n',
      'utf8',
    )
    const maintainedIndex = '# Wiki Index\n\n> Last updated: 2026-09-01 | Total pages: 1\n\n## Concepts\n- [[dramatic-rhythm]]：戏剧节奏\n'
    fs.writeFileSync(path.join(roleWiki, 'index.md'), maintainedIndex, 'utf8')

    const result = await ensureRoleProfile(projectId, role, { homeDir })
    expect(result).not.toBeNull()
    expect(fs.readFileSync(path.join(result!.wiki, 'index.md'), 'utf8')).toBe(maintainedIndex)
  })

  it('ensureRoleProfile respects native memory opt-outs and approval policy', async () => {
    const projectId = 'proj-memory-config'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    const configPath = roleConfigPath('director', homeDir)
    fs.writeFileSync(
      configPath,
      'memory:\n  memory_enabled: false\n  user_profile_enabled: false\n  write_approval: true\n',
      'utf8',
    )

    await ensureRoleProfile(projectId, role, { homeDir })
    const once = fs.readFileSync(configPath, 'utf8')
    await ensureRoleProfile(projectId, role, { homeDir })
    const twice = fs.readFileSync(configPath, 'utf8')

    expect(once).toMatch(/^\s{2}memory_enabled: false\s*$/m)
    expect(once).toMatch(/^\s{2}user_profile_enabled: false\s*$/m)
    expect(once).not.toMatch(/^\s{4}- memory\s*$/m)
    expect(once).toMatch(/^\s{2}write_approval: true\s*$/m)
    expect(twice).toBe(once)
  })

  it('does not inject external native skill paths even when the Hermes source directory is available', async () => {
    const projectId = 'proj-ext-dirs'
    makeProjectDir(projectId)
    process.env.OXLYC_HERMES_SOURCE_DIR = path.join(tmpRoot, 'hermes-src')
    fs.mkdirSync(path.join(process.env.OXLYC_HERMES_SOURCE_DIR, 'skills', 'research', 'llm-wiki'), { recursive: true })
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    await ensureRoleProfile(projectId, role, { homeDir })

    const config = fs.readFileSync(roleConfigPath('director', homeDir), 'utf8')
    expect(config).not.toContain('external_dirs:')
    expect(config).not.toContain(path.join(process.env.OXLYC_HERMES_SOURCE_DIR, 'skills'))

    // 幂等：重复同步不重复追加 external_dirs
    await ensureRoleProfile(projectId, role, { homeDir })
    const config2 = fs.readFileSync(roleConfigPath('director', homeDir), 'utf8')
    const expectedDir = path.join(process.env.OXLYC_HERMES_SOURCE_DIR!, 'skills')
    const occurrences = config2.split('\n').filter((line) => line.trim().startsWith('-') && line.includes(expectedDir)).length
    expect(occurrences).toBe(0)
  })

  it('leaves native skill installation and loading to Hermes on normal profile sync', async () => {
    const projectId = 'proj-no-bundled-marker'
    makeProjectDir(projectId)
    process.env.OXLYC_HERMES_SOURCE_DIR = path.join(tmpRoot, 'hermes-src-marker')
    fs.mkdirSync(path.join(process.env.OXLYC_HERMES_SOURCE_DIR, 'skills', 'research', 'llm-wiki'), { recursive: true })
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    await ensureRoleProfile(projectId, role, { homeDir })

    // 不写入控制 Hermes 原生技能的 opt-out 标记。
    expect(fs.existsSync(path.join(roleProfileHome('director', homeDir), '.no-bundled-skills'))).toBe(false)
    // 幂等：重复同步不报错，标记仍在
    await ensureRoleProfile(projectId, role, { homeDir })
    expect(fs.existsSync(path.join(roleProfileHome('director', homeDir), '.no-bundled-skills'))).toBe(false)
    const config = fs.readFileSync(roleConfigPath('director', homeDir), 'utf8')
    expect(config).not.toContain(path.join(process.env.OXLYC_HERMES_SOURCE_DIR, 'skills'))
  })

  it('preserves every native skill copy, edited skill, category description and custom sibling', async () => {
    const projectId = 'proj-prune'
    makeProjectDir(projectId)
    process.env.OXLYC_HERMES_SOURCE_DIR = path.join(tmpRoot, 'hermes-src-prune')
    // 模拟 Hermes 此前 seed 到 profile 本地的 bundled 副本
    const directorHome = roleProfileHome('director', homeDir)
    fs.mkdirSync(path.join(directorHome, 'skills', 'research', 'llm-wiki'), { recursive: true })
    fs.mkdirSync(path.join(directorHome, 'skills', 'creative', 'user-only-skill'), { recursive: true })
    fs.mkdirSync(path.join(directorHome, 'skills', 'oxlyc-roles', 'my-role-skill'), { recursive: true })
    // 源目录：research/llm-wiki 存在（bundled），creative/user-only-skill 不存在（用户独立，保留）
    fs.mkdirSync(path.join(process.env.OXLYC_HERMES_SOURCE_DIR, 'skills', 'research', 'llm-wiki'), { recursive: true })
    const sourceResearch = path.join(process.env.OXLYC_HERMES_SOURCE_DIR, 'skills', 'research')
    const localResearch = path.join(directorHome, 'skills', 'research')
    fs.writeFileSync(path.join(sourceResearch, 'llm-wiki', 'SKILL.md'), '# Official wiki')
    fs.writeFileSync(path.join(localResearch, 'llm-wiki', 'SKILL.md'), '# Official wiki')
    fs.writeFileSync(path.join(localResearch, 'DESCRIPTION.md'), '# User category description')
    for (const [name, localContent] of [['edited-skill', '# Edited by user'], ['user-only-skill', '# Private knowledge']]) {
      fs.mkdirSync(path.join(localResearch, name), { recursive: true })
      fs.writeFileSync(path.join(localResearch, name, 'SKILL.md'), localContent)
    }
    fs.mkdirSync(path.join(sourceResearch, 'edited-skill'), { recursive: true })
    fs.writeFileSync(path.join(sourceResearch, 'edited-skill', 'SKILL.md'), '# Official original')
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    await ensureRoleProfile(projectId, role, { homeDir })

    // 与 external_dirs 源目录同名的 bundled 副本被清理
    expect(fs.readFileSync(path.join(localResearch, 'llm-wiki', 'SKILL.md'), 'utf8')).toBe('# Official wiki')
    expect(fs.existsSync(path.join(directorHome, 'backups', 'bundled-skill-copies'))).toBe(false)
    expect(fs.readFileSync(path.join(localResearch, 'edited-skill', 'SKILL.md'), 'utf8')).toBe('# Edited by user')
    expect(fs.readFileSync(path.join(localResearch, 'user-only-skill', 'SKILL.md'), 'utf8')).toBe('# Private knowledge')
    expect(fs.readFileSync(path.join(localResearch, 'DESCRIPTION.md'), 'utf8')).toBe('# User category description')
    // 源目录中不存在的用户独立 skill 保留
    expect(fs.existsSync(path.join(directorHome, 'skills', 'creative', 'user-only-skill'))).toBe(true)
    // oxlyc 自定义 skill 保留
    expect(fs.existsSync(path.join(directorHome, 'skills', 'oxlyc-roles', 'my-role-skill'))).toBe(true)
  })

  it('writeRoleSkillsToProfile does not duplicate a toolkit skill into oxlyc-roles', async () => {
    const projectId = 'proj-no-dup-skill'
    makeProjectDir(projectId)
    const directorHome = roleProfileHome('director', homeDir)
    fs.mkdirSync(path.join(directorHome, 'skills', 'film-directing'), { recursive: true })
    fs.writeFileSync(path.join(directorHome, 'skills', 'film-directing', 'SKILL.md'), '---\nname: film-directing\n---\n# toolkit\n', 'utf8')
    fs.mkdirSync(path.join(directorHome, 'skills', 'oxlyc-roles', 'film-directing'), { recursive: true })
    fs.writeFileSync(path.join(directorHome, 'skills', 'oxlyc-roles', 'film-directing', 'SKILL.md'), '# duplicate\n', 'utf8')
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    await ensureRoleProfile(projectId, role, { homeDir })
    expect(fs.existsSync(path.join(directorHome, 'skills', 'film-directing', 'SKILL.md'))).toBe(true)
    expect(fs.existsSync(path.join(directorHome, 'skills', 'oxlyc-roles', 'film-directing', 'SKILL.md'))).toBe(false)
  })

  it('ensureRoleProfile strips leftover a2a_agents from the role profile', async () => {
    const projectId = 'proj-a2a-agents'
    makeProjectDir(projectId)
    const configPath = roleConfigPath('director', homeDir)
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    fs.writeFileSync(
      configPath,
      'a2a_agents:\n  cinematographer:\n    url: "http://127.0.0.1:9900/cinematographer"\n',
      'utf8',
    )
    await ensureRoleProfile(projectId, { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }, { homeDir })

    const directorConfig = fs.readFileSync(configPath, 'utf8')
    expect(directorConfig).not.toContain('a2a_agents:')
    expect(directorConfig).not.toContain('http://127.0.0.1:9900/cinematographer')
  })

  it('ensureRoleProfile writes project skills directly into the profile skills dir (no external_dirs)', async () => {
    const projectId = 'proj-2'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    const result = await ensureRoleProfile(projectId, role, { homeDir })
    expect(result!.skillsLinked).toBe(true)
    const profileHome = roleProfileHome('director', homeDir)
    // 角色 skill 直接落盘为 Hermes 原生 skill（profile/skills/oxlyc-roles/<name>/SKILL.md）
    const skillMd = path.join(profileHome, 'skills', 'oxlyc-roles', 'director-skill', 'SKILL.md')
    expect(fs.existsSync(skillMd)).toBe(true)
    const body = fs.readFileSync(skillMd, 'utf8')
    // 自动补了 Hermes 兼容的 YAML frontmatter（name/description）
    expect(body).toMatch(/^---\s*\nname: director-skill/)
    expect(body).toContain('导演技能')
    // 不再依赖 skills.external_dirs 外链
    const configPath = path.join(profileHome, 'config.yaml')
    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).not.toContain('external_dirs')
    // Hermes multiplex 下角色 Profile 必须禁用自建 API Server 端口（共享主 listener）
    expect(config).toContain('platforms:')
    expect(config).toContain('api_server:')
    expect(config).toContain('enabled: false')
  })

  it('ensureRoleProfile unconditionally registers oxlyc MCP into the role profile (no live-app gate)', async () => {
    const projectId = 'proj-mcp'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    // 固定端口 + 固定 token（readMcpPort / readToken）就绪，不依赖 app 是否在跑。
    mockMcp.port = 49152
    mockMcp.token = 'secret-token'

    const result = await ensureRoleProfile(projectId, role, { homeDir })
    expect(result).not.toBeNull()

    // 角色 Profile 的 config.yaml 应无条件包含 oxlyc MCP 条目（mcp_servers.oxlyc），
    // 让该角色的 Hermes agent 能 discover oxlyc 的画布/生成工具——即「直接写进角色里」。
    const configPath = path.join(roleProfileHome('director', homeDir), 'config.yaml')
    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).toContain('mcp_servers:')
    expect(config).toMatch(/^ {2}oxlyc_[a-f0-9]{16}:$/m)
    expect(config).toContain('http://127.0.0.1:49152/mcp')
    expect(config).toContain('Authorization: "Bearer secret-token"')
    expect(config).toContain('enabled: true')
  })

  it('ensureRoleProfile uses persisted port (回退端口) when available', async () => {
    const projectId = 'proj-mcp-fallback'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    // 固定端口 49152 被占用 → 回退到 49153 并持久化；同步角色时用持久化端口。
    mockMcp.port = 49153
    mockMcp.token = 'secret-token'

    await ensureRoleProfile(projectId, role, { homeDir })
    const configPath = path.join(roleProfileHome('director', homeDir), 'config.yaml')
    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).toContain('http://127.0.0.1:49153/mcp')
  })

  it('ensureRoleProfile skips MCP registration when port or token unavailable', async () => {
    const projectId = 'proj-nomcp'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    // 端口缺失（MCP server 从未启动/未持久化）→ 不应写入 oxlyc MCP 条目。
    mockMcp.port = null
    mockMcp.token = 'secret-token'

    await ensureRoleProfile(projectId, role, { homeDir })
    const configPath = path.join(roleProfileHome('director', homeDir), 'config.yaml')
    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).not.toContain('mcp_servers:')

    // token 缺失（从未 ensureToken）→ 同样跳过。
    mockMcp.port = 49152
    mockMcp.token = null
    await ensureRoleProfile(projectId, role, { homeDir })
    expect(config).not.toContain('mcp_servers:')
  })

  it('ensureRoleProfile provisions an independent wiki and sets WIKI_PATH', async () => {
    const projectId = 'proj-wiki'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    const result = await ensureRoleProfile(projectId, role, { homeDir })
    expect(result).not.toBeNull()

    const wikiDir = result!.wiki
    expect(wikiDir).toBe(roleWikiHome('director', homeDir))
    // 角色知识位于共享知识库内的子目录（不在角色 Profile 里另建独立 wiki）
    expect(wikiDir).toBe(path.join(homeDir, 'wiki', 'roles', 'film-director'))
    // Hermes llm-wiki 骨架
    expect(fs.existsSync(path.join(wikiDir, 'SCHEMA.md'))).toBe(true)
    expect(fs.existsSync(path.join(wikiDir, 'index.md'))).toBe(true)
    expect(fs.existsSync(path.join(wikiDir, 'log.md'))).toBe(true)
    expect(fs.existsSync(path.join(wikiDir, 'concepts'))).toBe(true)
    expect(fs.existsSync(path.join(wikiDir, 'entities'))).toBe(true)

    // 共享知识库根（单一知识库）也被初始化
    const sharedRoot = roleWikiRoot(homeDir)
    expect(fs.existsSync(path.join(sharedRoot, 'SCHEMA.md'))).toBe(true)
    expect(fs.existsSync(path.join(sharedRoot, 'index.md'))).toBe(true)
    expect(fs.existsSync(path.join(sharedRoot, 'log.md'))).toBe(true)
    expect(fs.existsSync(path.join(sharedRoot, 'roles'))).toBe(true)

    // 每个角色 Profile 的 .env 指向共享知识库里属于自己的子目录
    const envPath = path.join(roleProfileHome('director', homeDir), '.env')
    const env = fs.readFileSync(envPath, 'utf8')
    expect(env).toContain('WIKI_PATH=')
    expect(env).toContain(wikiDir)
    // 角色 Profile 里不再另建独立 wiki
    expect(fs.existsSync(path.join(roleProfileHome('director', homeDir), 'wiki'))).toBe(false)
  })

  it('ensureRoleProfile is idempotent for wiki provisioning', async () => {
    const projectId = 'proj-wiki-2'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    await ensureRoleProfile(projectId, role, { homeDir })
    await ensureRoleProfile(projectId, role, { homeDir })
    const env = fs.readFileSync(path.join(roleProfileHome('director', homeDir), '.env'), 'utf8')
    const occurrences = env.split('WIKI_PATH=').length - 1
    expect(occurrences).toBe(1)
  })

  it('ensureAllRoleProfiles syncs builtin + custom roles', async () => {
    const projectId = 'proj-3'
    makeProjectDir(projectId)
    const count = await ensureAllRoleProfiles(projectId, { homeDir })
    // director / screenwriter / cinematographer / gaffer / art-director / custom-abc
    expect(count).toBeGreaterThanOrEqual(6)
    expect(fs.existsSync(roleProfileHome('screenwriter', homeDir))).toBe(true)
    expect(fs.existsSync(roleProfileHome('custom-abc', homeDir))).toBe(true)
  })

  it('configureA2aForRoleProfiles strips leftover A2A from oxlyc and role profiles', async () => {
    const projectId = 'proj-a2a'
    makeProjectDir(projectId)
    const configPath = path.join(homeDir, 'profiles', 'oxlyc', 'config.yaml')
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    fs.writeFileSync(
      configPath,
      [
        'platforms:',
        '  a2a:',
        '    enabled: true',
        'a2a_agents:',
        '  film-director:',
        '    url: "http://127.0.0.1:9900/film-director"',
        'platform_toolsets:',
        '  api_server:',
        '    - a2a',
        '    - skills',
        '',
      ].join('\n'),
      'utf8',
    )
    await configureA2aForRoleProfiles(projectId, homeDir)
    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).toContain('enabled: false')
    expect(config).not.toContain('a2a_agents:')
    expect(config).not.toMatch(/^\s{4}- a2a\s*$/m)
    expect(config).toMatch(/^\s{4}- skills\s*$/m)
  })

  it('configureA2aForRoleProfiles is idempotent after stripping A2A leftovers', async () => {
    const projectId = 'proj-a2a-idempotent'
    makeProjectDir(projectId)
    const configPath = path.join(homeDir, 'profiles', 'oxlyc', 'config.yaml')
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    fs.writeFileSync(configPath, 'a2a_agents:\n  cinematographer:\n    url: "http://127.0.0.1:9900/cinematographer"\n', 'utf8')
    await configureA2aForRoleProfiles(projectId, homeDir)
    await configureA2aForRoleProfiles(projectId, homeDir)
    await configureA2aForRoleProfiles(projectId, homeDir)
    const config = fs.readFileSync(configPath, 'utf8')
    expect((config.match(/^a2a_agents:\s*$/gm) || []).length).toBe(0)
  })

  it('configureA2aForRoleProfiles strips CRLF A2A leftovers that the running app may rewrite', async () => {
    const projectId = 'proj-a2a-crlf'
    makeProjectDir(projectId)
    const configPath = path.join(homeDir, 'profiles', 'oxlyc', 'config.yaml')
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    fs.writeFileSync(
      configPath,
      [
        'platforms:',
        '  a2a:',
        '    enabled: true',
        'platform_toolsets:',
        '  api_server:',
        '    - skills',
        '    - a2a',
        'a2a_agents:',
        '  film-director:',
        '    url: "http://127.0.0.1:9900/film-director"',
        '',
      ].join('\r\n'),
      'utf8',
    )
    await configureA2aForRoleProfiles(projectId, homeDir)
    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).not.toContain('a2a_agents:')
    expect(config).not.toMatch(/^\s+-\s+a2a\s*$/m)
    expect(config).toMatch(/enabled:\s*false/)
  })

  it('configureA2aForRoleProfiles disables an existing A2A skeleton instead of expanding it', async () => {
    const projectId = 'proj-a2a-skeleton'
    makeProjectDir(projectId)
    const mainConfig = path.join(homeDir, 'profiles', 'oxlyc', 'config.yaml')
    fs.mkdirSync(path.dirname(mainConfig), { recursive: true })
    fs.writeFileSync(mainConfig, 'model:\n  default: ""\nplatforms:\n  a2a:\n    enabled: true\n')
    await configureA2aForRoleProfiles(projectId, homeDir)
    const config = fs.readFileSync(mainConfig, 'utf8')
    expect(config).toContain('enabled: false')
    expect(config).not.toContain('port: 9900')
    expect(config).not.toContain('profile: "film-director"')
  })

  it('deleteRoleProfile removes the profile dir idempotently', async () => {
    const projectId = 'proj-4'
    makeProjectDir(projectId)
    const role = { id: 'custom-abc', name: '选角导演', department: '导演组', description: '', avatarText: '选', builtIn: false }
    await ensureRoleProfile(projectId, role, { homeDir })
    const home = roleProfileHome('custom-abc', homeDir)
    expect(fs.existsSync(home)).toBe(true)
    expect(deleteRoleProfile('custom-abc', homeDir)).toBe(true)
    expect(fs.existsSync(home)).toBe(false)
    expect(deleteRoleProfile('custom-abc', homeDir)).toBe(true)
  })

  it('ensureRoleProfile is idempotent (skill files not duplicated, config not repeated)', async () => {
    const projectId = 'proj-5'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }

    await ensureRoleProfile(projectId, role, { homeDir })
    await ensureRoleProfile(projectId, role, { homeDir })
    const profileHome = roleProfileHome('director', homeDir)
    // skill 落盘幂等：SKILL.md 只出现一次、内容一致
    const skillMd = path.join(profileHome, 'skills', 'oxlyc-roles', 'director-skill', 'SKILL.md')
    expect(fs.existsSync(skillMd)).toBe(true)
    const skCount = (fs.readdirSync(path.join(profileHome, 'skills', 'oxlyc-roles', 'director-skill')).filter((n) => n === 'SKILL.md')).length
    expect(skCount).toBe(1)
    // 不再写 external_dirs
    const configPath = path.join(profileHome, 'config.yaml')
    const config = fs.readFileSync(configPath, 'utf8')
    expect(config).not.toContain('external_dirs')
    // 幂等：platforms.api_server.enabled: false 不应重复追加
    const apiServerDisabledCount = (config.match(/^platforms:\s*\n\s{2}api_server:\s*$/gm) || []).length
    expect(apiServerDisabledCount).toBe(1)
    const a2aCount = (config.match(/^\s{4}- a2a\s*$/gm) || []).length
    expect(a2aCount).toBe(0)
    expect((config.match(/^\s{4}- kanban\s*$/gm) || []).length).toBe(1)
    expect((config.match(/^\s{4}- skills\s*$/gm) || []).length).toBe(1)
  })

  it('ensureRoleProfile syncs the resolved API runtime into the role profile config + .env (so A2A-forwarded hermes chat has a provider)', async () => {
    // 模拟 app 里已配置好共享推理提供方（这正是「单独和摄影师说话可以」的前提）。
    // 但此前该配置只随每轮请求由 app 下发，角色 Profile 自身 config.yaml/.env 没有；
    // 导演 a2a_call 摄影师时 Hermes 以 HERMES_HOME 指向摄影师 Profile 重新拉起
    // `hermes chat`，该 Profile 若没 provider 就会报「当前环境未配置推理提供方」。
    const saved = {
      key: process.env.OXLYC_ONBOARDING_AGENT_KEY,
      baseUrl: process.env.OXLYC_ONBOARDING_AGENT_BASE_URL,
      model: process.env.OXLYC_ONBOARDING_AGENT_MODEL,
      provider: process.env.OXLYC_ONBOARDING_AGENT_PROVIDER,
    }
    process.env.OXLYC_ONBOARDING_AGENT_KEY = 'sk-abc123'
    process.env.OXLYC_ONBOARDING_AGENT_BASE_URL = 'https://api.example.com/v1'
    process.env.OXLYC_ONBOARDING_AGENT_MODEL = 'example/model-1'
    process.env.OXLYC_ONBOARDING_AGENT_PROVIDER = 'openai-compatible'

    const projectId = 'proj-provider'
    makeProjectDir(projectId)
    const role = { id: 'director', name: '导演', department: '导演组', description: '', avatarText: '导', builtIn: true }
    await ensureRoleProfile(projectId, role, { homeDir })

    // config.yaml 应写入 model 块（provider=custom + model + base_url）
    const configPath = path.join(homeDir, 'profiles', 'film-director', 'config.yaml')
    const config = fs.readFileSync(configPath, 'utf8')
    expect(parse(config).model).toMatchObject({ provider: 'custom', default: 'example/model-1', base_url: 'https://api.example.com/v1' })

    // .env 应写入 OPENAI_API_KEY / OPENAI_BASE_URL（Hermes 自定义 OpenAI-compatible 端点约定）
    const envPath = path.join(homeDir, 'profiles', 'film-director', '.env')
    const env = fs.readFileSync(envPath, 'utf8')
    expect(env).toContain('OPENAI_API_KEY=sk-abc123')
    expect(env).toContain('OPENAI_BASE_URL=https://api.example.com/v1')
    // Hermes 不会把 OPENAI_API_KEY 泄露给任意第三方 host；custom endpoint 还需要
    // 与 host 对应的专用变量（api.example.com -> EXAMPLE_API_KEY）。
    expect(env).toContain('EXAMPLE_API_KEY=sk-abc123')

    // Main/gateway profile powers wake + auxiliary decision/judge paths and
    // must inherit the same general runtime, not require another API setup.
    expect(syncGeneralApiRuntimeToMainProfile(homeDir)).toBe(true)
    const mainConfig = fs.readFileSync(path.join(homeDir, 'profiles', 'oxlyc', 'config.yaml'), 'utf8')
    const mainEnv = fs.readFileSync(path.join(homeDir, 'profiles', 'oxlyc', '.env'), 'utf8')
    expect(mainConfig).toContain('default: "example/model-1"')
    expect(parse(mainConfig).model.base_url).toBe('https://api.example.com/v1')
    expect(mainEnv).toContain('OPENAI_API_KEY=sk-abc123')
    expect(mainEnv).toContain('EXAMPLE_API_KEY=sk-abc123')

    // 幂等：再调一次不产生重复 model 块 / 重复 key
    await ensureRoleProfile(projectId, role, { homeDir })
    const config2 = fs.readFileSync(configPath, 'utf8')
    expect((config2.match(/^model:\s*$/gm) || []).length).toBe(1)
    expect(parse(config2).model.provider).toBe('custom')
    const env2 = fs.readFileSync(envPath, 'utf8')
    expect((env2.match(/^OPENAI_API_KEY=/gm) || []).length).toBe(1)

    for (const [key, value] of Object.entries({ OXLYC_ONBOARDING_AGENT_KEY: saved.key, OXLYC_ONBOARDING_AGENT_BASE_URL: saved.baseUrl, OXLYC_ONBOARDING_AGENT_MODEL: saved.model, OXLYC_ONBOARDING_AGENT_PROVIDER: saved.provider })) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  })

  it('configureA2aForRoleProfiles enables A2A routing while keeping Kanban when the setting is on', async () => {
    const projectId = 'proj-a2a-enabled'
    makeProjectDir(projectId)
    await ensureAllRoleProfiles(projectId, { homeDir })
    writeCollaborationSettings({ a2aEnabled: true })

    await configureA2aForRoleProfiles(projectId, homeDir)

    const main = fs.readFileSync(path.join(homeDir, 'profiles', 'oxlyc', 'config.yaml'), 'utf8')
    expect(main).toMatch(/^\s{2}a2a:\s*\n\s{4}enabled:\s*true/m)
    expect(main).toContain('port: 9900')
    expect(main).toContain('a2a_agents:')
    expect(main).toMatch(/^\s{4}- a2a\s*$/m)
    expect(main).toMatch(/^\s{4}- kanban\s*$/m)

    const director = fs.readFileSync(roleConfigPath('director', homeDir), 'utf8')
    expect(director).toContain('a2a_agents:')
    expect(director).toMatch(/^\s{4}- a2a\s*$/m)
    expect(director).toMatch(/^\s{4}- kanban\s*$/m)

    // 每轮对话都会再次 ensureRoleProfile；开启状态不能被这一步清回 Kanban-only。
    const directorRole = listProjectRoleProfiles(projectId).find((role) => role.id === 'director')
    expect(directorRole).toBeTruthy()
    await ensureRoleProfile(projectId, directorRole!, { homeDir })
    const afterTurnSync = fs.readFileSync(roleConfigPath('director', homeDir), 'utf8')
    expect(afterTurnSync).toContain('a2a_agents:')
    expect(afterTurnSync).toMatch(/^\s{4}- a2a\s*$/m)
    expect(afterTurnSync).toMatch(/^\s{4}- kanban\s*$/m)
  })

  it('inherits Codex login across crew while preserving a department override', () => {
    const director = path.join(homeDir, 'profiles', 'film-director');
    const gaffer = path.join(homeDir, 'profiles', 'gaffer');
    const camera = path.join(homeDir, 'profiles', 'cinematographer');
    for (const home of [director, gaffer, camera]) fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(director, 'config.yaml'), 'model: { provider: openai-codex, default: gpt-6-astra }');
    fs.writeFileSync(path.join(director, '.env'), 'API_SERVER_KEY=local-director');
    fs.writeFileSync(path.join(gaffer, 'config.yaml'), 'model: { provider: custom, default: cheap-model, base_url: https://example.com }');
    fs.writeFileSync(path.join(gaffer, '.oxlyc-runtime-source.json'), JSON.stringify({ mode: 'custom' }));
    fs.writeFileSync(path.join(camera, '.env'), 'OPENAI_API_KEY=stale-key\nAPI_SERVER_KEY=local-camera\n');
    copyDirectorApiRuntimeToCrewProfiles(homeDir);
    expect(parse(fs.readFileSync(path.join(camera, 'config.yaml'), 'utf8')).model).toEqual({ provider: 'openai-codex', default: 'gpt-6-astra' });
    expect(fs.readFileSync(path.join(camera, '.env'), 'utf8')).toBe('API_SERVER_KEY=local-camera\n');
    expect(parse(fs.readFileSync(path.join(gaffer, 'config.yaml'), 'utf8')).model.default).toBe('cheap-model');
  });

  it('copies only the director current runtime and removes a stale provider endpoint from generated profiles', () => {
    const director = path.join(homeDir, 'profiles', 'film-director')
    const gaffer = path.join(homeDir, 'profiles', 'gaffer')
    const main = path.join(homeDir, 'profiles', 'oxlyc')
    for (const home of [director, gaffer, main]) fs.mkdirSync(home, { recursive: true })
    fs.writeFileSync(path.join(director, 'config.yaml'), 'model:\n  provider: "custom"\n  default: "deepseek-v4-flash"\n  base_url: "https://api.deepseek.com/v1"\n')
    fs.writeFileSync(path.join(director, '.env'), [
      'API_SERVER_KEY=director-local',
      'OPENAI_API_KEY=sk-current',
      'OPENAI_BASE_URL=https://api.deepseek.com/v1',
      'DEEPSEEK_API_KEY=sk-current',
      'DEEPSEEK_BASE_URL=https://api.deepseek.com/v1',
      'BAIDU_API_KEY=sk-stale',
      'BAIDU_BASE_URL=https://api.aidrama.hogee.baidu.com/v1',
      '',
    ].join('\n'))
    fs.writeFileSync(path.join(gaffer, '.env'), 'API_SERVER_KEY=gaffer-local\nBAIDU_BASE_URL=https://api.aidrama.hogee.baidu.com/v1\n')
    fs.writeFileSync(path.join(main, '.env'), 'API_SERVER_KEY=main-local\nBAIDU_API_KEY=sk-stale\n')

    copyDirectorApiRuntimeToCrewProfiles(homeDir)

    for (const home of [director, gaffer, main]) {
      const env = fs.readFileSync(path.join(home, '.env'), 'utf8')
      expect(env).toContain('OPENAI_BASE_URL=https://api.deepseek.com/v1')
      expect(env).toContain('DEEPSEEK_BASE_URL=https://api.deepseek.com/v1')
      expect(env).not.toContain('BAIDU_BASE_URL=')
      expect(env).not.toContain('BAIDU_API_KEY=')
    }
    expect(fs.readFileSync(path.join(gaffer, '.env'), 'utf8')).toContain('API_SERVER_KEY=gaffer-local')
    expect(fs.readFileSync(path.join(main, '.env'), 'utf8')).toContain('API_SERVER_KEY=main-local')
  })
})
