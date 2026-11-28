import { migrateProfileModelConfig, readProfileModelRuntime, RESPONSES_KEY_ENV, RESPONSES_PROVIDER, type ProfileModelRuntime } from './modelRuntimeConfig'
import { ProfileSyncError } from './profileSyncError'
import { syncSavedBotModel } from '../../bots/botModelConfig'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { listProjectRoleProfiles, readRoleWorkspaceSettings, resolveGeneralApiRuntime, resolveRoleApiRuntime, type ProjectRoleProfile, type ProjectRoleSkillFile, type RoleApiRuntime } from '../../roles/roleProfileStore'
import { hermesActiveProfile, hermesRoot, hermesProfileHome, ensureMainProfile, ensureProfileDirs } from './hermesHome'
import { readMcpPort } from '../../capabilityCore/lockfile'
import { registerOxlycMcpInHermes } from '../../capabilityCore/hermesMcpRegistration'
import { readToken } from '../../capabilityCore/security'
import { readCollaborationSettings } from '../../settings/collaborationSettings'
import { provisionStoryboardRole, STORYBOARD_ROLE_ID } from '../../roles/storyboardRole'
import { releaseNativeSkillOwnership } from './nativeSkillOwnership'
import { ensureProjectScopePlugin } from './projectScopePlugin'
import {
  disableProfilePlugin,
  ensureA2aBlockWithServed,
  ensureConfigA2aAgents,
  ensureModelProviderBlock,
  ensureProfilePluginEnabled,
  ensureRoleApiServerDisabled,
  ensureRoleApiServerSkillsToolset,
  sanitizeKanbanOnlyConfig,
  sanitizeStandaloneStoryboardConfig,
  stripTopLevelYamlBlock,
  vendorApiKeyEnvName,
  vendorBaseUrlEnvName,
} from './roleProfileConfig'
import { ensureMemoryFiles, ensureRoleWiki, ensureSharedWikiRoot, writeSoul } from './roleProfileContent'
import { ensureRoleWikiPlugin, ROLE_WIKI_PLUGIN_ID, ensureProjectBoardPlugin, PROJECT_BOARD_PLUGIN_ID } from './roleWikiPlugin'
import { profileNameForRole } from '../../shared/roleProfileName'
export { profileNameForRole } from '../../shared/roleProfileName'

export { vendorApiKeyEnvName, vendorBaseUrlEnvName } from './roleProfileConfig'

/**
 * 角色 → Hermes Profile 同步器（阶段 B：每个角色都是 Hermes 里真实存在的独立 Agent）。
 *
 * 目标架构：Hermes Profile 是角色实际运行位置，oxlyc 负责项目壳与受管剧组母版恢复。
 *   - 导演/编剧/摄影/灯光/美术以及用户新增的任何角色，本体都存在于 Hermes。
 *   - 每个角色 = 一个独立 Hermes Profile（~/.hermes/profiles/<roleId>/），
 *     自带 config.yaml / .env / SOUL.md / skills/ / memories/。
 *   - 普通与自定义角色的 SOUL/skill 由 roleProfileStore 直接读写 Hermes Profile；
 *     内置影视剧组只在首次供给时使用打包母版；用户在设置中主动恢复默认后才还原。
 *   - oxlyc 项目目录不持久化角色本体，只保留轻量角色注册表与 oxlyc 侧设置；
 *     剧组母版属于应用资源，不属于任何用户项目资源目录。
 *   - oxlyc 只负责：选择角色、发任务、展示执行过程和接收结果。
 *   - 角色成长、长期记忆、多步骤执行、角色协作都由 Hermes 负责。
 *
 * 本模块职责：
 *   1. ensureRoleProfiles(projectId) — 保证每个项目角色都有对应 Hermes Profile，
 *      补齐 config.yaml / .env / wiki / A2A 等后台资产（SOUL/skill 已在 roleProfileStore 写入 Profile）。
 *   2. ensureRoleProfile(projectId, roleId) — 单个角色的幂等补齐。
 *   3. deleteRoleProfile(roleId) — 删除自定义角色时同步删除对应 Profile。
 *   4. profileApiKeyFor(roleId) — 为每个 Profile 生成/复用独立的 API_SERVER_KEY
 *      （Hermes multiplex 下每个 named profile 需要自己的密钥，fail-closed）。
 *
 * 设计约束：
 *   - 模型与 provider 使用 YAML 路径更新，保留其他配置。
 *   - 写操作幂等：profile 已存在则跳过创建，只更新 SOUL/skills/memories。
 *   - 密钥不落日志、不跨 IPC 明文暴露。
 */

export const DEFAULT_ROLE_PROFILE = 'oxlyc'

export function roleProfileHome(roleId: string, homeDir = os.homedir()): string {
  return hermesProfileHome(profileNameForRole(roleId), homeDir)
}

export function roleConfigPath(roleId: string, homeDir = os.homedir()): string {
  return path.join(roleProfileHome(roleId, homeDir), 'config.yaml')
}

export function roleEnvPath(roleId: string, homeDir = os.homedir()): string {
  return path.join(roleProfileHome(roleId, homeDir), '.env')
}

export function roleSoulPath(roleId: string, homeDir = os.homedir()): string {
  return path.join(roleProfileHome(roleId, homeDir), 'SOUL.md')
}

/** 共享知识库根（Hermes llm-wiki 维护的单一知识库根）。位于 `${HERMES_HOME}/wiki`。 */
export function roleWikiRoot(homeDir = os.homedir()): string {
  return path.join(hermesRoot(homeDir), 'wiki')
}

/** 角色在共享知识库内对应的子目录（不在角色 Profile 里另建独立 wiki）。 */
export function roleWikiHome(roleId: string, homeDir = os.homedir()): string {
  return path.join(roleWikiRoot(homeDir), 'roles', profileNameForRole(roleId))
}

/** Profile 级 API_SERVER_KEY 的 env 名（Hermes multiplex 每个 named profile 独立 key）。 */
export function profileApiKeyEnvName(roleId: string): string {
  return `API_SERVER_KEY_ROLE_${profileNameForRole(roleId).toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`
}

function readOrInitConfig(home: string): string {
  const file = path.join(home, 'config.yaml')
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

/**
 * 把角色 skill 直接落盘为 Hermes 原生 skill（Hermes profile 为 skill 唯一真身）。
 *
 * Hermes 从 `${HERMES_HOME}/skills/<分类>/<技能>/SKILL.md` 扫描技能（YAML frontmatter + 正文）。
 * 这里把每个角色 skill 文件转换成一个独立 skill 目录，写进角色 Profile 的 skills/ 下，
 * 取代此前的 `skills.external_dirs` 外链——让 profile 真正持有 skill 文件本体，
 * 而不是仅挂载一个外部目录引用。
 */
export function writeRoleSkillsToProfile(home: string, skills: readonly ProjectRoleSkillFile[]): number {
  const skillsRoot = path.join(home, 'skills', 'oxlyc-roles')
  fs.mkdirSync(skillsRoot, { recursive: true })
  const desiredNames = new Set<string>()
  let written = 0
  for (const skill of skills) {
    if (!skill || !String(skill.name || '').trim()) continue
    const safeName = String(skill.name)
      .trim()
      .replace(/\.md$/i, '')
      .replace(/[^a-zA-Z0-9\u4e00-\u9fff_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60)
    if (!safeName) continue
    // Profile 原生 skill 已经落在 skills/<name>/。再写一份 oxlyc-roles/<name>
    // 会让 Hermes skill_view 报 Ambiguous，Kanban worker 加载失败；原生目录始终优先。
    if (fs.existsSync(path.join(home, 'skills', safeName, 'SKILL.md'))) continue
    desiredNames.add(safeName)
    const skillDir = path.join(skillsRoot, safeName)
    fs.mkdirSync(skillDir, { recursive: true })
    const content = String(skill.content || '').trim()
    const frontmatterName = safeName
    const frontmatterDesc = `oxlyc 角色 skill（${safeName}）：影视创作与剧组协作的专业方法。`
    // 若正文已含 YAML frontmatter，则原样保留；否则补一个最小 frontmatter，
    // 让 Hermes 能正常索引该 skill（agentskills.io 兼容格式要求 name/description）。
    let body = content
    if (!/^---\s*\n/.test(content)) {
      body = ['---', `name: ${frontmatterName}`, `description: ${frontmatterDesc}`, '---', '', content].join('\n')
    }
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), body, 'utf8')
    // skill 附带的 references/ 子目录（如 Film Crew Profiles v2 的引用知识库）：
    // 逐文件落盘，与 SKILL.md 一起组成完整 skill 树。
    if (skill.references && typeof skill.references === 'object') {
      const refDir = path.join(skillDir, 'references')
      fs.mkdirSync(refDir, { recursive: true })
      for (const [refName, refContent] of Object.entries(skill.references)) {
        if (!refName || typeof refContent !== 'string') continue
        // 只允许平级文件名，避免路径穿越写进任意位置。
        const safeRef = path.basename(refName)
        if (!safeRef || safeRef === '.' || safeRef === '..') continue
        fs.writeFileSync(path.join(refDir, safeRef), refContent, 'utf8')
      }
    }
    written += 1
  }
  // 清理已不存在的 skill：移除 profile 里 `oxlyc-roles/` 下不再属于该角色的旧 skill 目录。
  for (const name of fs.readdirSync(skillsRoot)) {
    if (!desiredNames.has(name)) {
      const stale = path.join(skillsRoot, name)
      try {
        fs.rmSync(stale, { recursive: true, force: true })
      } catch {
        // 清理失败不阻断主流程。
      }
    }
  }
  pruneCollidingOxlycRoleSkills(home)
  return written
}

/**
 * 删掉 `skills/oxlyc-roles/<name>` 里与 Profile 原生 `skills/<name>` 重名的副本。
 * Hermes 按 skill 名索引，两份同名会 Ambiguous，部门 Kanban worker 就加载不了。
 */
export function pruneCollidingOxlycRoleSkills(home: string): void {
  const skillsRoot = path.join(home, 'skills')
  const oxlycRoles = path.join(skillsRoot, 'oxlyc-roles')
  if (!fs.existsSync(oxlycRoles)) return
  let names: string[]
  try {
    names = fs.readdirSync(oxlycRoles)
  } catch {
    return
  }
  for (const name of names) {
    if (!fs.existsSync(path.join(skillsRoot, name, 'SKILL.md'))) continue
    try {
      fs.rmSync(path.join(oxlycRoles, name), { recursive: true, force: true })
    } catch {
      // 清理失败不阻断主流程。
    }
  }
}

/**
 * 构建 `a2a_agents` 出站清单的 YAML 行（每个项目角色一个出站 peer）。
 * 返回以 `a2a_agents:` 开头的行数组；无角色时返回空数组。
 */
function buildRoleA2aAgentsLines(projectId: string): string[] {
  let roles: ProjectRoleProfile[]
  try {
    roles = listProjectRoleProfiles(projectId)
  } catch {
    roles = []
  }
  const agents: string[] = []
  for (const role of roles) {
    if (role.id === STORYBOARD_ROLE_ID) continue
    const slug = profileNameForRole(role.id)
    const port = 9900
    agents.push(
      `  ${slug}:`,
      `    url: "http://127.0.0.1:${port}/${slug}"`,
      `    auth: { type: bearer, token: "" }`,
      `    timeout: 300`,
    )
  }
  return agents.length ? ['a2a_agents:', ...agents] : []
}

/**
 * 把 app 解析到的共享 API runtime 同步进角色 Profile 的 config.yaml + .env，
 * 让该 Profile 被 A2A 自主调起（hermes chat）时有推理提供方可用。
 * 任何失败不阻断主流程（Profile 同步保持容错）。
 */
export function syncApiRuntimeToProfile(runtime: RoleApiRuntime | null, home: string, options: { honorBotSelection?: boolean } = {}): void {
  if (options.honorBotSelection !== false && syncSavedBotModel(home, { allowUnavailable: true })) return
  if (!runtime || !runtime.model) return
  const configPath = path.join(home, 'config.yaml')
  const previous = readProfileModelRuntime(readOrInitConfig(home))
  const ownedKeys = previous ? currentRuntimeEnvKeys(previous) : new Set<string>()
  const envEntries: Record<string, string> = {}
  if (runtime.provider === 'openai-codex') {
    atomicWrite(configPath, ensureModelProviderBlock(readOrInitConfig(home), runtime))
  } else if (runtime.provider === 'anthropic') {
    envEntries.ANTHROPIC_API_KEY = runtime.apiKey
    const isDefault = /anthropic\.com/i.test(runtime.baseUrl)
    atomicWrite(configPath, ensureModelProviderBlock(readOrInitConfig(home), {
      provider: 'anthropic',
      model: runtime.model,
      baseUrl: isDefault ? undefined : runtime.baseUrl,
    }))
    if (!isDefault) envEntries.ANTHROPIC_BASE_URL = runtime.baseUrl
  } else {
    if (runtime.apiType === 'openai-responses') envEntries[RESPONSES_KEY_ENV] = runtime.apiKey
    envEntries.OPENAI_API_KEY = runtime.apiKey
    envEntries.OPENAI_BASE_URL = runtime.baseUrl
    const vendorKey = vendorApiKeyEnvName(runtime.baseUrl)
    const vendorBaseUrl = vendorBaseUrlEnvName(runtime.baseUrl)
    if (vendorKey) envEntries[vendorKey] = runtime.apiKey
    if (vendorBaseUrl) envEntries[vendorBaseUrl] = runtime.baseUrl
    atomicWrite(configPath, ensureModelProviderBlock(readOrInitConfig(home), {
      provider: 'custom',
      apiType: runtime.apiType,
      model: runtime.model,
      baseUrl: runtime.baseUrl,
      apiKey: runtime.apiKey,
    }))
  }
  for (const key of Object.keys(envEntries)) ownedKeys.add(key)
  replaceProfileApiEnv(home, envEntries, ownedKeys)
}

/** Sync the frontend general API into the gateway/main profile as well. */
export function syncGeneralApiRuntimeToMainProfile(homeDir = os.homedir()): boolean {
  try {
    const runtime = resolveGeneralApiRuntime()
    if (!runtime) return false
    syncApiRuntimeToProfile(runtime, ensureMainProfile(homeDir))
    return true
  } catch (error) {
    console.warn('[profile-sync]', new ProfileSyncError(hermesActiveProfile(), '主配置模型同步', error).message)
    return false
  }
}

function syncRoleApiRuntimeToProfile(projectId: string, role: ProjectRoleProfile, home: string): void {
  syncApiRuntimeToProfile(resolveRoleApiRuntime(projectId, role.id), home)
  atomicWrite(path.join(home, '.oxlyc-runtime-source.json'), JSON.stringify({ mode: readRoleWorkspaceSettings(projectId, role.id).apiMode }))
}

/** 幂等合并 .env：同步项以当前 app 配置为准，已有 key 原位更新，其余配置保持不变。 */
function upsertEnv(home: string, entries: Record<string, string>): void {
  const file = path.join(home, '.env')
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch {
    text = ''
  }
  const normalizedText = text.replace(/\r\n/g, '\n')
  const lines = normalizedText.split('\n').filter((line) => line.trim())
  const pending = new Map(Object.entries(entries))
  const nextLines = lines.map((line) => {
    const separator = line.indexOf('=')
    if (separator < 0) return line
    const key = line.slice(0, separator).trim()
    if (!pending.has(key)) return line
    const value = pending.get(key) as string
    pending.delete(key)
    return `${key}=${value}`
  })
  for (const [key, value] of pending) nextLines.push(`${key}=${value}`)
  const next = nextLines.join('\n') + '\n'
  if (next === normalizedText) return
  const tmp = `${file}.oxlyc-tmp`
  fs.writeFileSync(tmp, next, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
}

export type RoleProfileSyncResult = {
  roleId: string
  profile: string
  home: string
  created: boolean
  soulWritten: boolean
  skillsLinked: boolean
  apiKey: string
  /** 角色在共享知识库内的子目录（Hermes llm-wiki 维护的共享知识库 roles/<roleId>/）。 */
  wiki: string
}

export type SyncOptions = {
  homeDir?: string
  /** Task admission must report the exact failing profile instead of claiming readiness. */
  throwOnError?: boolean
  /** 强制重建 Profile 目录（默认 false：幂等，已存在则跳过）。 */
  force?: boolean
}

function generateProfileApiKey(): string {
  return crypto.randomBytes(24).toString('base64url')
}

/** 为角色 Profile 解析 API_SERVER_KEY：优先读 .env，无则生成并持久化。 */
export function ensureRoleProfileApiKey(roleId: string, homeDir = os.homedir()): string {
  const home = roleProfileHome(roleId, homeDir)
  const envFile = path.join(home, '.env')
  try {
    const text = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : ''
    const match = text.split('\n').find((line) => line.startsWith('API_SERVER_KEY='))
    if (match) {
      const key = match.slice('API_SERVER_KEY='.length).trim()
      if (key.length >= 16) return key
    }
  } catch {
    // fall through to generate
  }
  const key = generateProfileApiKey()
  ensureProfileDirs(home)
  upsertEnv(home, { API_SERVER_KEY: key })
  return key
}

/**
 * 把 oxlyc MCP server 注册进指定角色 Profile 的 config.yaml（mcp_servers.oxlyc）。
 *
 * 主 Profile（oxlyc）的 Hermes gateway 能 discover 到 oxlyc 的画布/生成工具（toolset
 * `mcp-oxlyc`），但各角色（导演/编剧/美术等）是独立的 Hermes Profile，各自有独立的
 * config.yaml。若不把 oxlyc MCP 同步进角色 Profile，该角色的 Hermes agent 就调不到
 * oxlyc 的画布工具——生成区的 Agent（经导演驱动的其它角色）便无法真正落图片/落节点。
 *
 * oxlyc MCP HTTP server 使用固定端口（49152，占用时回退并持久化到固定路径），
 * token 也是固定的（首次生成后不再变），因此这里**无条件**把 oxlyc MCP 端点直接写进
 * 角色 Profile，不依赖 app 是否在跑。app 关着时 Hermes 连不上该端点没关系：启动时
 * discover 不到就跳过工具，app 一开即可连上，自愈。行级合并、幂等（与
 * hermesMcpRegistration 同策略）；任何失败不阻断主流程。
 */
function registerOxlycMcpForRoleProfile(roleId: string, homeDir = os.homedir()): void {
  try {
    const port = readMcpPort()
    if (!port) return
    const token = readToken()
    if (!token) return
    registerOxlycMcpInHermes({
      url: `http://127.0.0.1:${port}/mcp`,
      token,
      profile: profileNameForRole(roleId),
      // The registration API's homeDir is a user-home override. When Hermes
      // already declares an explicit root, let the shared resolver use it so
      // MCP lands beside this role instead of under `<root>/.hermes`.
      homeDir: (process.env.HERMES_HOME || '').trim() ? undefined : homeDir,
    })
  } catch {
    // 注册失败不阻断主流程。
  }
}

/**
 * 保证项目角色有对应 Hermes Profile，并同步 SOUL / skills 外链 / 记忆 / 密钥。
 * 返回同步结果；任何异常返回 null（调用方只记日志，不阻断主流程）。
 */
export function ensureRoleProfile(projectId: string, role: ProjectRoleProfile, options: SyncOptions = {}): RoleProfileSyncResult | null {
  try {
    const homeDir = options.homeDir || os.homedir()
    const home = roleProfileHome(role.id, homeDir)
    const standalone = role.id === STORYBOARD_ROLE_ID
    if (standalone) provisionStoryboardRole({ homeDir })
    const created = options.force ? true : !fs.existsSync(path.join(home, 'config.yaml'))

    ensureProfileDirs(home)
    ensureMemoryFiles(home)
    const wikiPluginInstalled = ensureRoleWikiPlugin(home)
    if (!standalone) ensureProjectBoardPlugin(home)

    // 1) SOUL.md
    let soul = ''
    try {
      soul = readRoleWorkspaceSettings(projectId, role.id).soul || ''
    } catch {
      soul = ''
    }
    if (!soul) {
      // 内置角色没有自定义 SOUL 时，用角色定义生成一个。
      soul = `# ${role.name}\n\n你是当前影视项目的${role.name}，隶属${role.department}。${role.description ? `\n\n${role.description}` : ''}\n`
    }
    writeSoul(home, soul)

    // 2) skills：方案 A 下 Hermes profile 为 skill 唯一真身。
    // 直接把角色 skill 落盘到 Profile 的 skills/ 目录（Hermes 原生 skill 结构），
    // 取代此前的 skills.external_dirs 外链（外部目录引用 → 真实持有文件本体）。
    let skillsLinked = false
    try {
      const roleSkills = readRoleWorkspaceSettings(projectId, role.id).skills || []
      skillsLinked = writeRoleSkillsToProfile(home, roleSkills) > 0
    } catch {
      skillsLinked = false
    }

    // Hermes owns native skills. Only retire settings written by the old Oxlyc adapter.
    releaseNativeSkillOwnership(home)
    pruneCollidingOxlycRoleSkills(home)

    // 2.5) Hermes multiplex：角色 Profile 共享主 listener，必须禁用自行绑定的 API Server 端口。
    // 否则 Hermes 检测到 port-binding platform（SecondaryPortBindingConfigError）会跳过该 Profile
    // 全部 adapter 的启动（含 A2A），并产生噪音日志。幂等：已存在 enabled: false 则跳过。
    const collaboration = readCollaborationSettings()
    const baseConfig = ensureRoleApiServerDisabled(migrateProfileModelConfig(readOrInitConfig(home)))
    const roleConfigText = collaboration.a2aEnabled && !standalone
      ? ensureConfigA2aAgents(
          ensureA2aApiToolset(ensureRoleApiServerSkillsToolset(sanitizeKanbanOnlyConfig(baseConfig), collaboration.sessionSearchEnabled)),
          buildRoleA2aAgentsLines(projectId),
        )
      : ensureRoleApiServerSkillsToolset(sanitizeKanbanOnlyConfig(baseConfig), collaboration.sessionSearchEnabled)
    const configText = wikiPluginInstalled
      ? ensureProfilePluginEnabled(roleConfigText, ROLE_WIKI_PLUGIN_ID)
      : roleConfigText
    atomicWrite(path.join(home, 'config.yaml'), standalone
      ? sanitizeStandaloneStoryboardConfig(configText)
      : disableProfilePlugin(configText, PROJECT_BOARD_PLUGIN_ID))
    ensureProjectScopePlugin(home)

    // 2.6) 把 oxlyc MCP server 注册进该角色 Profile（mcp_servers.oxlyc）。
    // 这样该角色的 Hermes agent 才能 discover 到 oxlyc 的画布/生成工具，真正落图/落节点。
    registerOxlycMcpForRoleProfile(role.id, homeDir)

    // 2.7) 把 app 解析到的共享 API runtime 同步进该角色 Profile 的 config.yaml + .env。
    // 这样导演 a2a_call 摄影师等角色、Hermes 以 HERMES_HOME 指向该 Profile 重新拉起
    // `hermes chat` 时，该 Profile 自带推理提供方（model/provider/base_url + key），
    // 不再报「当前环境未配置推理提供方」。幂等；失败静默（Hermes 直连链路仍可用）。
    syncRoleApiRuntimeToProfile(projectId, role, home)

    // 3) MEMORY.md 只归 Hermes 原生 memory 工具维护，保存跨项目通用经验。
    // 项目事实和项目专属角色知识都由会话入口按 projectId 动态注入，避免跨项目串库。

    // 3.5) 共享知识库（Hermes llm-wiki 维护的单一知识库）
    // 共享知识库根 = ${HERMES_HOME}/wiki；每个角色在共享知识库内建立自己的子目录
    // roles/<roleId>/（不在角色 Profile 里另建独立 wiki）。各 Profile 角色的
    // WIKI_PATH 指向自己在共享知识库里的子目录，从而读取属于自己的知识库。
    const sharedWikiRoot = roleWikiRoot(homeDir)
    ensureSharedWikiRoot(sharedWikiRoot)
    const roleWikiDir = roleWikiHome(role.id, homeDir)
    ensureRoleWiki(roleWikiDir, role.name)
    upsertEnv(home, { WIKI_PATH: roleWikiDir })
    // 主 Profile 也把 WIKI_PATH 指向共享知识库根，便于统一维护。
    try { upsertEnv(ensureMainProfile(homeDir), { WIKI_PATH: sharedWikiRoot }) }
    catch (error) { console.warn('[profile-sync]', new ProfileSyncError(hermesActiveProfile(), '共享知识库路径同步', error).message) }

    // 4) Profile 级 API_SERVER_KEY
    const apiKey = ensureRoleProfileApiKey(role.id, homeDir)

    return {
      roleId: role.id,
      profile: profileNameForRole(role.id),
      home,
      created,
      soulWritten: true,
      skillsLinked,
      apiKey,
      wiki: roleWikiDir,
    }
  } catch (error) {
    const failure = error instanceof ProfileSyncError ? error : new ProfileSyncError(profileNameForRole(role.id), '角色配置同步', error)
    if (options.throwOnError) throw failure
    console.warn('[profile-sync]', failure.message)
    return null
  }
}


/**
 * 测试注入：替换项目目录解析器（保留向后兼容；方案 A 下 roleProfileSync 读取
 * skill 改走 roleProfileStore 自身的解析器，这里不再消费传入的 resolver）。
 */
export function setRoleProfileSyncDirResolverForTests(_resolver: (projectId: string) => string | null): void {
  // 兼容保留：无操作。
}

/** 确保项目所有角色（内置 + 自定义）都有 Hermes Profile。返回成功同步的角色数。 */
export function ensureAllRoleProfiles(projectId: string, options: SyncOptions = {}): number {
  // Main/gateway profile powers background wakes, decision/judge helpers and
  // other non-role Hermes paths. It must inherit the same frontend general API.
  syncGeneralApiRuntimeToMainProfile(options.homeDir)
  let roles: ProjectRoleProfile[]
  try {
    roles = listProjectRoleProfiles(projectId)
  } catch {
    return 0
  }
  let count = 0
  for (const role of roles) {
    const result = ensureRoleProfile(projectId, role, options)
    if (result) count += 1
  }
  // 非会议场景 A2A：导演等角色通过 A2A 直接找其它角色 Profile 沟通。
  try {
    configureA2aForRoleProfiles(projectId, options.homeDir)
  } catch {
    // A2A 配置失败不阻断主流程。
  }
  return count
}

/** 删除自定义角色时同步删除其 Hermes Profile（幂等，目录不存在则忽略）。 */
export function deleteRoleProfile(roleId: string, homeDir = os.homedir()): boolean {
  try {
    const home = roleProfileHome(roleId, homeDir)
    if (fs.existsSync(home)) {
      fs.rmSync(home, { recursive: true, force: true })
    }
    return true
  } catch {
    return false
  }
}

function atomicWrite(target: string, content: string): void {
  if (fs.existsSync(target) && fs.readFileSync(target, 'utf8') === content) return
  const tmp = `${target}.${crypto.randomUUID()}.oxlyc-tmp`
  try {
    fs.writeFileSync(tmp, content, 'utf8')
    fs.renameSync(tmp, target)
  } finally { fs.rmSync(tmp, { force: true }) }
}

/**
 * 协作已改走 Kanban。这个入口仍由项目打开/角色列表调用，但现在做的是
 * 清掉残留 A2A（platform_toolsets / a2a_agents / platforms.a2a.enabled），
 * 避免导演继续误调 a2a_call。
 */
export function configureA2aForRoleProfiles(_projectId: string, homeDir = os.homedir()): void {
  try {
    if (readCollaborationSettings().a2aEnabled) {
      enableA2aForRoleProfiles(_projectId, homeDir)
      syncCrewApiRuntimes(_projectId, homeDir)
      return
    }
    const homes = new Set<string>([ensureMainProfile(homeDir)])
    const profilesRoot = path.join(hermesRoot(homeDir), 'profiles')
    if (fs.existsSync(profilesRoot)) {
      for (const name of fs.readdirSync(profilesRoot)) {
        const home = path.join(profilesRoot, name)
        try {
          if (fs.statSync(home).isDirectory()) homes.add(home)
        } catch {
          // skip
        }
      }
    }
    for (const home of homes) {
      const configPath = path.join(home, 'config.yaml')
      if (!fs.existsSync(configPath)) continue
      atomicWrite(configPath, path.basename(home) === STORYBOARD_ROLE_ID
        ? sanitizeStandaloneStoryboardConfig(fs.readFileSync(configPath, 'utf8'))
        : sanitizeKanbanOnlyConfig(fs.readFileSync(configPath, 'utf8')))
      pruneCollidingOxlycRoleSkills(home)
      try {
        fs.rmSync(path.join(home, 'cache', 'tool_discovery_cache.json'), { force: true })
      } catch {
        // 旧工具缓存清不掉不阻断。
      }
    }
    syncCrewApiRuntimes(_projectId, homeDir)
  } catch {
    // 清理失败不阻断主流程。
  }
}

function enableA2aForRoleProfiles(projectId: string, homeDir: string): void {
  let roles: ProjectRoleProfile[]
  try { roles = listProjectRoleProfiles(projectId) } catch { roles = [] }
  roles = roles.filter((role) => role.id !== STORYBOARD_ROLE_ID)
  if (roles.length === 0) return

  const agentsLines = buildRoleA2aAgentsLines(projectId)
  const served: string[] = []
  for (const role of roles) {
    const slug = profileNameForRole(role.id)
    served.push(
      `        ${slug}:`,
      `          profile: "${slug}"`,
      `          name: "${String(role.name).replace(/"/g, '\\"')}"`,
      `          description: "${String(role.department || role.name).replace(/"/g, '\\"')}"`,
    )
  }

  const mainHome = ensureMainProfile(homeDir)
  const homes = new Set<string>([mainHome, ...roles.map((role) => roleProfileHome(role.id, homeDir))])
  for (const home of homes) {
    if (!fs.existsSync(home)) continue
    const configPath = path.join(home, 'config.yaml')
    let config = sanitizeKanbanOnlyConfig(readOrInitConfig(home))
    config = ensureA2aApiToolset(config)
    config = ensureConfigA2aAgents(stripTopLevelYamlBlock(config, 'a2a_agents'), agentsLines)
    if (home === mainHome) config = ensureA2aBlockWithServed(config, served)
    atomicWrite(configPath, config)
    try { fs.rmSync(path.join(home, 'cache', 'tool_discovery_cache.json'), { force: true }) } catch { /* best effort */ }
  }
}

function readEnvMap(home: string): Map<string, string> {
  const out = new Map<string, string>()
  try {
    const text = fs.readFileSync(path.join(home, '.env'), 'utf8')
    for (const line of text.split(/\r?\n/)) {
      const separator = line.indexOf('=')
      if (separator < 1) continue
      const key = line.slice(0, separator).trim()
      const value = line.slice(separator + 1).trim()
      if (key) out.set(key, value)
    }
  } catch {
    // missing .env is fine
  }
  return out
}

function currentRuntimeEnvKeys(model: ProfileModelRuntime): Set<string> {
  const keys = new Set<string>()
  if (model.provider === 'openai-codex') return keys
  if (model.provider === RESPONSES_PROVIDER) keys.add(RESPONSES_KEY_ENV)
  if (model.provider === 'anthropic') {
    keys.add('ANTHROPIC_API_KEY')
    keys.add('ANTHROPIC_BASE_URL')
    return keys
  }
  keys.add('OPENAI_API_KEY')
  keys.add('OPENAI_BASE_URL')
  if (model.baseUrl) {
    const vendorKey = vendorApiKeyEnvName(model.baseUrl)
    const vendorBaseUrl = vendorBaseUrlEnvName(model.baseUrl)
    if (vendorKey) keys.add(vendorKey)
    if (vendorBaseUrl) keys.add(vendorBaseUrl)
  }
  return keys
}

function ensureA2aApiToolset(text: string): string {
  const base = ensureRoleApiServerSkillsToolset(text)
  const lines = base.split('\n')
  const platformIndex = lines.findIndex((line) => /^platform_toolsets:\s*$/.test(line))
  if (platformIndex < 0) return base
  let platformEnd = lines.length
  for (let i = platformIndex + 1; i < lines.length; i += 1) {
    if (/^\S/.test(lines[i]) && lines[i].trim()) { platformEnd = i; break }
  }
  const apiIndex = lines.findIndex((line, index) => index > platformIndex && index < platformEnd && /^\s{2}api_server:\s*$/.test(line))
  if (apiIndex < 0) return base
  let apiEnd = platformEnd
  for (let i = apiIndex + 1; i < platformEnd; i += 1) {
    if (/^\s{2}\S/.test(lines[i]) && lines[i].trim()) { apiEnd = i; break }
  }
  if (lines.slice(apiIndex + 1, apiEnd).some((line) => /^\s*-\s*a2a\s*$/.test(line))) return base
  lines.splice(apiEnd, 0, '    - a2a')
  return lines.join('\n').replace(/\n{3,}/g, '\n\n')
}

/** Generated profiles own one active inference runtime; remove stale copied provider credentials. */
function replaceProfileApiEnv(home: string, entries: Record<string, string>, ownedKeys?: Set<string>): void {
  const file = path.join(home, '.env')
  let text = ''
  try { text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') } catch { /* missing is fine */ }
  const managed = (key: string) => key !== 'API_SERVER_KEY' && (ownedKeys ? ownedKeys.has(key) : (
    key === 'OPENAI_API_KEY' || key === 'OPENAI_BASE_URL'
    || key === 'ANTHROPIC_API_KEY' || key === 'ANTHROPIC_BASE_URL'
    || /^[A-Z0-9_]+_(?:API_KEY|BASE_URL)$/.test(key)
  ))
  const preserved = text.split('\n').filter((line) => {
    if (!line.trim()) return false
    const separator = line.indexOf('=')
    return separator < 1 || !managed(line.slice(0, separator).trim())
  })
  const next = [...preserved, ...Object.entries(entries).map(([key, value]) => `${key}=${value}`)].join('\n') + '\n'
  if (next === text) return
  fs.mkdirSync(home, { recursive: true })
  const tmp = `${file}.oxlyc-tmp`
  fs.writeFileSync(tmp, next, { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
}

function extractModelRuntime(configText: string): ProfileModelRuntime | null {
  return readProfileModelRuntime(configText)
}

/** Project dispatch always uses each department's own selection. General means general, not director. */
export function syncCrewApiRuntimes(projectId: string, homeDir = os.homedir()): void {
  for (const roleId of ['cinematographer', 'gaffer', 'art-director', 'screenwriter']) {
    const home = roleProfileHome(roleId, homeDir)
    if (!fs.existsSync(home)) continue
    try {
      const runtime = resolveRoleApiRuntime(projectId, roleId)
      if (!runtime) throw new Error('text-api-unavailable')
      syncApiRuntimeToProfile(runtime, home)
      atomicWrite(path.join(home, '.oxlyc-runtime-source.json'), JSON.stringify({ mode: readRoleWorkspaceSettings(projectId, roleId).apiMode }))
    } catch (error) { throw new ProfileSyncError(profileNameForRole(roleId), '部门模型同步', error) }
  }
  // Main profile is not a department; its unrelated failure must not block a valid director.
  syncGeneralApiRuntimeToMainProfile(homeDir)
}

/** Legacy bootstrap without a project. Never overwrite a role with an explicit selection. */
export function copyDirectorApiRuntimeToCrewProfiles(homeDir = os.homedir()): void {
  const directorHome = hermesProfileHome('film-director', homeDir)
  const general = resolveGeneralApiRuntime()
  if (general) {
    for (const roleId of ['cinematographer', 'gaffer', 'production-designer', 'screenwriter']) {
      const home = hermesProfileHome(roleId, homeDir)
      if (!fs.existsSync(home)) continue
      try {
        if (['custom', 'catalog'].includes(JSON.parse(fs.readFileSync(path.join(home, '.oxlyc-runtime-source.json'), 'utf8')).mode)) continue
      } catch { /* Unconfigured departments inherit general. */ }
      syncApiRuntimeToProfile(general, home)
    }
    syncGeneralApiRuntimeToMainProfile(homeDir)
    return
  }
  // Only truly pre-settings profiles may use the legacy bootstrap. Never use a
  // custom director as an implicit default or hide a now-unavailable selection.
  if (fs.existsSync(path.join(directorHome, '.oxlyc-runtime-source.json'))) return
  const sourceEnv = readEnvMap(directorHome)
  const model = extractModelRuntime(readOrInitConfig(directorHome))
  if (!model) return
  const allowedKeys = currentRuntimeEnvKeys(model)
  const payload: Record<string, string> = {}
  for (const [key, value] of sourceEnv) {
    if (value && allowedKeys.has(key)) payload[key] = value
  }
  // Director is generated too: cleanse obsolete provider entries at the source after reading them.
  replaceProfileApiEnv(directorHome, payload)
  for (const roleId of ['cinematographer', 'gaffer', 'production-designer', 'screenwriter']) {
    const home = hermesProfileHome(roleId, homeDir)
    if (!fs.existsSync(home)) continue
    try {
      if (['custom', 'catalog'].includes(JSON.parse(fs.readFileSync(path.join(home, '.oxlyc-runtime-source.json'), 'utf8')).mode)) continue
    } catch { /* legacy profiles inherit the director */ }
    const nextConfig = ensureModelProviderBlock(readOrInitConfig(home), model)
    atomicWrite(path.join(home, 'config.yaml'), nextConfig)
    replaceProfileApiEnv(home, payload)
  }
  const main = hermesProfileHome(hermesActiveProfile(), homeDir)
  if (fs.existsSync(main)) {
    try {
      atomicWrite(path.join(main, 'config.yaml'), ensureModelProviderBlock(readOrInitConfig(main), model))
      replaceProfileApiEnv(main, payload)
    } catch (error) { console.warn('[profile-sync]', new ProfileSyncError(hermesActiveProfile(), '旧主配置迁移', error).message) }
  }
}
