import { parseDocument, isMap, isScalar, isSeq, type Document, type Pair } from 'yaml'
import fs from 'node:fs'
import { writeProfileModelRuntime, type ProfileModelRuntime } from './modelRuntimeConfig'

/**
 * Profile config.yaml 统一走「结构化读取 → 修改 → 序列化」（与 modelRuntimeConfig
 * 的 parseDocument 模式一致），不再对 Hermes 的 YAML 文本做正则手术：键结构属于
 * Hermes 的内部实现，正则按缩进匹配会在上游改版时静默失效或写出畸形配置。
 *
 * 解析层容忍旧文本合并器遗留的重复键：按「最后一个非空标量生效」去重——兼容旧合并器留下的空值
 * 占位；在交给严格拒绝重复键的 Hermes 配置读取器之前修复（真实案例：bot Profile 的 model.default 重复键）。
 * 其它解析错误跳过本次改写并告警，绝不覆盖原配置。
 */
type MutationState = { changed: boolean }

function mutateConfig(text: string, context: string, mutate: (doc: Document, state: MutationState) => void): string {
  const doc = parseDocument(text || '')
  let repairedDuplicates = false
  if (doc.errors.length) {
    if (!doc.errors.every(error => error.code === 'DUPLICATE_KEY')) {
      console.warn(`[profile-config] ${context}: config.yaml 解析失败，跳过本次改写（${doc.errors[0].message.slice(0, 160)}）`)
      return text
    }
    if (!dedupeDuplicateKeys(doc.contents)) {
      console.warn(`[profile-config] ${context}: 存在无法安全去重的重复键，跳过本次改写`)
      return text
    }
    doc.errors = []
    repairedDuplicates = true
  }
  const state: MutationState = { changed: repairedDuplicates }
  try {
    mutate(doc, state)
  } catch (error) {
    console.warn(`[profile-config] ${context}: 结构化改写失败，保留原配置`, error instanceof Error ? error.message : error)
    return text
  }
  if (!state.changed) return text
  return doc.toString({ lineWidth: 0 })
}

function scalarText(value: unknown): string | null {
  return isScalar(value) && value.value !== null && value.value !== undefined ? String(value.value) : null
}

/**
 * getIn 对标量返回原始 JS 值、对集合返回节点——两种形态都要能读出文本。
 * 仅用于「这个位置是否为一个标量」的判定；CST 层的键值仍走 scalarText。
 */
function primitiveText(value: unknown): string | null {
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return scalarText(value)
}

/** 遍历整棵 YAML 树合并重复键：保留首次出现的位置（含注释），取最后一个非空标量为值。 */
function dedupeDuplicateKeys(node: unknown): boolean {
  if (isMap(node)) {
    const groups = new Map<string, Pair[]>()
    const kept: Pair[] = []
    for (const pair of node.items) {
      const key = scalarText(pair.key)
      if (key === null) { kept.push(pair); continue }
      const group = groups.get(key)
      if (group) group.push(pair)
      else { groups.set(key, [pair]); kept.push(pair) }
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue
      if (!group.every(pair => isScalar(pair.value))) return false
      const selected = [...group].reverse().find(pair => (scalarText(pair.value) ?? '').trim()) ?? group[group.length - 1]!
      group[0]!.value = selected.value
    }
    node.items = kept.filter(pair => {
      const key = scalarText(pair.key)
      const group = key === null ? undefined : groups.get(key)
      return !group || group.length < 2 || pair === group[0]
    })
    return node.items.every(pair => dedupeDuplicateKeys(pair.value))
  }
  if (isSeq(node)) return node.items.every(item => dedupeDuplicateKeys(item))
  return true
}

/** 字符串列表读取：仅当现值是「纯标量序列」时返回条目，其余形态返回 null（由调用方决定重建）。 */
function stringSeqItems(value: unknown): string[] | null {
  if (!isSeq(value)) return null
  const items = value.items.map(item => scalarText(item))
  return items.some(item => item === null) ? null : items as string[]
}

/** 清理工具配置中的旧项；技能配置完全由 Hermes 和用户管理。 */
function removeStringItemEverywhere(node: unknown, item: string): boolean {
  let removed = false
  if (isSeq(node)) {
    for (let index = node.items.length - 1; index >= 0; index -= 1) {
      const value = node.items[index]
      if (scalarText(value) === item) { node.items.splice(index, 1); removed = true; continue }
      if (removeStringItemEverywhere(value, item)) removed = true
    }
    return removed
  }
  if (isMap(node)) {
    for (const pair of node.items) {
      if (scalarText(pair.key) !== 'skills' && removeStringItemEverywhere(pair.value, item)) removed = true
    }
  }
  return removed
}

function looksLikeAbsolutePath(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/')
}

/** R2：移除指向不存在目录的配置项——删前逐条告警，不再静默。 */
function removeMissingPathEntries(node: unknown, removed: string[]): void {
  if (isSeq(node)) {
    for (let index = node.items.length - 1; index >= 0; index -= 1) {
      const value = node.items[index]
      const text = scalarText(value)
      if (text !== null && looksLikeAbsolutePath(text) && !fs.existsSync(text)) {
        removed.push(text)
        node.items.splice(index, 1)
        continue
      }
      removeMissingPathEntries(value, removed)
    }
    return
  }
  if (isMap(node)) {
    for (const pair of node.items) if (scalarText(pair.key) !== 'skills') removeMissingPathEntries(pair.value, removed)
  }
}

/**
 * 确保角色 Profile 的 config.yaml 中 `platforms.api_server.enabled: false`。
 * Hermes multiplex 模式下，secondary profile 共享主 listener（/p/<roleId>/ 前缀），
 * 不得自行绑定 API Server 端口。若不显式关闭，Hermes 检测到 port-binding platform
 * 会抛 SecondaryPortBindingConfigError（虽被跳过，但会产生噪音日志并跳过该 Profile
 * 全部 adapter 的启动）。结构化幂等：已是 false 则不落盘。
 */
export function ensureRoleApiServerDisabled(text: string): string {
  return mutateConfig(text, 'ensureRoleApiServerDisabled', (doc, state) => {
    if (doc.getIn(['platforms', 'api_server', 'enabled']) === false) return
    doc.setIn(['platforms', 'api_server', 'enabled'], false)
    state.changed = true
  })
}

/** API 会话显式装载 kanban + skills；顶层 toolsets 另负责 Kanban 自身授权。 */
// 官方 Hermes 在 platform_toolsets 中使用 MCP server 的配置键（oxlyc），
// 运行时才把它映射为 mcp-oxlyc 工具集。
export const ROLE_API_SERVER_TOOLSETS = ['kanban', 'skills', 'wiki', 'oxlyc']

/** Translate the legacy app setting to Hermes' native skill loading key once. */
export function migrateLegacySkillAutoLoad(text: string): string {
  return mutateConfig(text, 'migrateLegacySkillAutoLoad', (doc, state) => {
    const legacy = stringSeqItems(doc.getIn(['skills', 'always_load']))
    if (legacy === null) return
    // An explicit native list, including [], is the user's current choice.
    if (doc.hasIn(['skills', 'auto_load'])) {
      if (stringSeqItems(doc.getIn(['skills', 'auto_load'])) === null) return
    } else {
      doc.setIn(['skills', 'auto_load'], legacy)
    }
    doc.deleteIn(['skills', 'always_load'])
    state.changed = true
  })
}

/** 角色 Profile 里带哈希后缀的 oxlyc MCP server 配置键（mcp_servers.<name>）。 */
function scopedMcpServerName(doc: Document): string | null {
  const servers = doc.getIn(['mcp_servers'])
  if (!isMap(servers)) return null
  for (const pair of servers.items) {
    const key = scalarText(pair.key)
    if (key && /^oxlyc_[a-f0-9]{16}$/.test(key)) return key
  }
  return null
}

/** Disable an app-owned plugin without disturbing native or user plugins. */
export function disableProfilePlugin(text: string, pluginId: string): string {
  return mutateConfig(text, 'disableProfilePlugin', (doc, state) => {
    const existing = doc.getIn(['plugins', 'enabled'])
    const items = stringSeqItems(existing)
    if (items?.includes(pluginId)) {
      doc.setIn(['plugins', 'enabled'], items.filter(item => item !== pluginId))
      state.changed = true
    } else if (primitiveText(existing) === pluginId) {
      doc.setIn(['plugins', 'enabled'], [])
      state.changed = true
    }
    if (doc.hasIn(['plugins', 'entries', pluginId])) {
      doc.deleteIn(['plugins', 'entries', pluginId])
      state.changed = true
    }
  })
}

/** Enable one profile-local native plugin without disturbing sibling plugin settings. */
export function ensureProfilePluginEnabled(text: string, pluginId: string): string {
  const cleanId = pluginId.trim()
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/u.test(cleanId)) throw new Error('Invalid Hermes plugin id')
  return mutateConfig(text, 'ensureProfilePluginEnabled', (doc, state) => {
    const existing = doc.getIn(['plugins', 'enabled'])
    if (existing === undefined) {
      doc.setIn(['plugins', 'enabled'], [cleanId])
      state.changed = true
      return
    }
    const scalarForm = primitiveText(existing)
    if (scalarForm !== null) {
      // 标量形态（enabled: wiki）展开为列表，避免写入 `enabled: wiki` + 列表项的混合结构。
      doc.setIn(['plugins', 'enabled'], [scalarForm, cleanId])
      state.changed = true
      return
    }
    const items = stringSeqItems(existing)
    if (!items) return // 非纯标量列表（异常形态）→ 不硬改。
    if (items.includes(cleanId)) return
    doc.setIn(['plugins', 'enabled'], [...items, cleanId])
    state.changed = true
  })
}

/** 补齐受管角色的 API 工具。未指定列表时保留 Hermes 的完整默认工具集。 */
export function ensureApiServerMemoryToolset(text: string): string {
  return mutateConfig(text, 'ensureApiServerMemoryToolset', (doc, state) => {
    const items = stringSeqItems(doc.getIn(['platform_toolsets', 'api_server']))
    if (!items?.length || items.includes('memory')) return
    const memory = doc.get('memory', true)
    if (memory && (!isMap(memory) || (memory.has('memory_enabled') && memory.get('memory_enabled') !== true))) return
    const disabled = doc.getIn(['agent', 'disabled_toolsets'])
    // Hermes also accepts a scalar encoding of this list. Leave it to the
    // native resolver rather than trying to reinterpret an opt-out here.
    if (disabled !== undefined && stringSeqItems(disabled)?.includes('memory') !== false) return
    doc.setIn(['platform_toolsets', 'api_server'], [...items, 'memory'])
    state.changed = true
  })
}

/** 仅为没有记忆配置的模板写入兼容默认值。已配置的开关和缺省字段由 Hermes 处理。 */
export function ensurePersistentMemoryEnabled(text: string): string {
  return mutateConfig(text, 'ensurePersistentMemoryEnabled', (doc, state) => {
    if (doc.has('memory')) return
    doc.set('memory', { memory_enabled: true, user_profile_enabled: true })
    state.changed = true
  })
}

/**
 * 确保角色 Profile 的 `platform_toolsets.api_server` 启用 `kanban` + `skills` + 只读 `wiki`，
 * 并去掉残留的 `a2a`。
 *
 * `kanban` 让 API Server 会话真正装载看板工具，`skills` 提供技能管理工具，`wiki` 只允许
 * 查询当前 Profile 对应的已整理页面，不开放任意文件读写。协作改走共享 Kanban，`a2a`
 * 留在工具列表里会让导演继续误调 a2a_call。
 */
export function ensureRoleApiServerSkillsToolset(text: string, sessionSearchEnabled = false): string {
  return mutateConfig(text, 'ensureRoleApiServerSkillsToolset', (doc, state) => {
    const scopedName = scopedMcpServerName(doc)
    const required = ROLE_API_SERVER_TOOLSETS.map(name => name === 'oxlyc' && scopedName ? scopedName : name)
    if (sessionSearchEnabled && !required.includes('session_search')) required.push('session_search')
    const existing = doc.getIn(['platform_toolsets', 'api_server'])
    if (existing === undefined) {
      doc.setIn(['platform_toolsets', 'api_server'], required)
      state.changed = true
      return
    }
    const items = stringSeqItems(existing)
    if (!items) return
    const kept = items.filter(name => name !== 'a2a' && name !== 'session_search')
    const missing = required.filter(name => !kept.includes(name))
    if (missing.length === 0 && kept.length === items.length) return
    doc.setIn(['platform_toolsets', 'api_server'], [...kept, ...missing])
    state.changed = true
  })
}

/** 删除指定的顶层键（旧 stripTopLevelYamlBlock 的结构化等价）。 */
export function stripTopLevelYamlBlock(text: string, key: string): string {
  return mutateConfig(text, `stripTopLevelYamlBlock(${key})`, (doc, state) => {
    if (!doc.hasIn([key])) return
    doc.deleteIn([key])
    state.changed = true
  })
}

function disableA2aPlatform(text: string): string {
  return mutateConfig(text, 'disableA2aPlatform', (doc, state) => {
    const enabled = doc.getIn(['platforms', 'a2a', 'enabled'])
    if (enabled === undefined || enabled === false) return
    doc.setIn(['platforms', 'a2a', 'enabled'], false)
    state.changed = true
  })
}

export function sanitizeKanbanOnlyConfig(text: string): string {
  let next = stripTopLevelYamlBlock(text, 'a2a_agents')
  next = mutateConfig(next, 'sanitizeKanbanOnlyConfig/a2a-toolset', (doc, state) => {
    if (removeStringItemEverywhere(doc.contents, 'a2a')) state.changed = true
  })
  next = ensureRoleApiServerSkillsToolset(next)
  next = ensureApiServerMemoryToolset(next)
  next = ensurePersistentMemoryEnabled(next)
  next = disableA2aPlatform(next)
  return mutateConfig(next, 'sanitizeKanbanOnlyConfig/missing-dirs', (doc, state) => {
    const removed: string[] = []
    removeMissingPathEntries(doc.contents, removed)
    if (removed.length) {
      console.warn(`[profile-config] 已移除指向不存在目录的配置项：${removed.join(' , ')}`)
      state.changed = true
    }
  })
}

/** Standalone storyboard role has tools for its own work, not crew dispatch. */
export function sanitizeStandaloneStoryboardConfig(text: string): string {
  let next = sanitizeKanbanOnlyConfig(text)
  next = stripTopLevelYamlBlock(next, 'toolsets')
  for (const item of ['kanban', 'a2a', 'session_search']) {
    next = mutateConfig(next, `sanitizeStandaloneStoryboardConfig/${item}`, (doc, state) => {
      if (removeStringItemEverywhere(doc.contents, item)) state.changed = true
    })
  }
  next = mutateConfig(next, 'sanitizeStandaloneStoryboardConfig/vision', (doc, state) => {
    const existing = doc.getIn(['platform_toolsets', 'api_server'])
    if (existing === undefined) {
      doc.setIn(['platform_toolsets', 'api_server'], ['vision'])
      state.changed = true
      return
    }
    const items = stringSeqItems(existing)
    if (!items || items.includes('vision')) return
    doc.setIn(['platform_toolsets', 'api_server'], ['vision', ...items])
    state.changed = true
  })
  return mutateConfig(next, 'sanitizeStandaloneStoryboardConfig/toolsets', (doc, state) => {
    const scopedName = scopedMcpServerName(doc) || 'oxlyc'
    const required = ['skills', 'vision', scopedName]
    const existing = stringSeqItems(doc.getIn(['toolsets']))
    if (existing && existing.length === required.length && required.every((name, index) => existing[index] === name)) return
    doc.setIn(['toolsets'], required)
    state.changed = true
  })
}

/**
 * 把 `a2a_agents` 出站清单合并进角色/主 Profile 的 config.yaml。
 * `a2a_call` 通过 ``load_config()`` 读当前 active Profile 的 `a2a_agents` 来解析 peer；
 * 因此每个要主动找别的角色的 Profile（导演等）都必须有自己的出站清单，而不只是主 Profile。
 * 结构化幂等：已存在 `a2a_agents` 则不重复写。
 */
export function ensureConfigA2aAgents(text: string, agentsLines: string[]): string {
  if (agentsLines.length === 0) return text
  const fragment = parseDocument(agentsLines.join('\n')).toJS() as { a2a_agents?: Record<string, unknown> }
  if (!fragment?.a2a_agents || typeof fragment.a2a_agents !== 'object') return text
  return mutateConfig(text, 'ensureConfigA2aAgents', (doc, state) => {
    if (doc.hasIn(['a2a_agents'])) return
    doc.setIn(['a2a_agents'], fragment.a2a_agents)
    state.changed = true
  })
}

/**
 * 把 `platforms.a2a.enabled/extra.port/extra.agents` 合并进主 Profile 的 config.yaml。
 *
 * 主 Profile 骨架在 ensureMainProfile 里已铺好 `platforms.a2a.enabled: true`；
 * 这里补充 `extra.port: 9900` 与 served agents（当前项目每个角色一行），并支持
 * 已存在 `agents:` 时按 slug 去重追加（保留其它项目已注册的角色，只补本项目）。
 * 结构化幂等：同一 slug 不重复写；重复调用安全。
 */
export function ensureA2aBlockWithServed(text: string, served: string[]): string {
  const fragment = served.length
    ? parseDocument(served.join('\n')).toJS() as Record<string, unknown>
    : {}
  return mutateConfig(text, 'ensureA2aBlockWithServed', (doc, state) => {
    if (doc.getIn(['platforms', 'a2a', 'enabled']) !== true) {
      doc.setIn(['platforms', 'a2a', 'enabled'], true)
      state.changed = true
    }
    if (doc.getIn(['platforms', 'a2a', 'extra', 'port']) !== 9900) {
      doc.setIn(['platforms', 'a2a', 'extra', 'port'], 9900)
      state.changed = true
    }
    const agentsPath = ['platforms', 'a2a', 'extra', 'agents']
    const existing = doc.getIn(agentsPath)
    if (existing !== undefined && !isMap(existing)) {
      doc.setIn(agentsPath, {})
      state.changed = true
    }
    const known = new Set<string>()
    const agentsMap = doc.getIn(agentsPath)
    if (isMap(agentsMap)) {
      for (const pair of agentsMap.items) {
        const slug = scalarText(pair.key)
        if (slug) known.add(slug)
      }
    }
    for (const [slug, value] of Object.entries(fragment)) {
      if (known.has(slug)) continue
      doc.setIn([...agentsPath, slug], value)
      state.changed = true
    }
  })
}

/**
 * 把「推理提供方」的 `model:` 块合并进 Profile 的 config.yaml。
 *
 * 导演 a2a_call 摄影师等角色时，Hermes 在 A2A adapter（_forward_to_profile）里以
 * `HERMES_HOME` 指向该角色 Profile，重新拉起 `hermes chat` 进程去跑那个 Profile。
 * 这个过程**没有** oxlyc 每轮显式下发的 model/provider/baseUrl/apiKey（那只在 app 直接
 * 驱动角色会话时才带上），所以 Profile 自己的 config.yaml/.env 必须自带推理提供方，
 * 否则该角色一被 A2A 调起就报「当前环境未配置推理提供方」。这里把 app 解析到的
 * 共享 API runtime（model/provider/base_url）落进每个角色 Profile，让自主 A2A 链路闭环。
 *
 * 兼容 provider：`custom`（任意 OpenAI-compatible 端点，配 base_url）与 `anthropic`。
 * 幂等：已存在 `model:` 块时按 key 覆盖 provider/default/base_url，不重复追加。
 */
export function ensureModelProviderBlock(text: string, model: ProfileModelRuntime): string {
  return writeProfileModelRuntime(text, model)
}

/**
 * Hermes 对 custom endpoint 不会把通用 OPENAI_API_KEY 发送到任意第三方域名，
 * 而是按主机名寻找供应商专用变量（例如 api.deepseek.com -> DEEPSEEK_API_KEY）。
 * 这里保持与 Hermes runtime_provider 的派生规则一致。
 */
export function vendorApiKeyEnvName(baseUrl: string): string | null {
  try {
    const hostname = new URL(baseUrl).hostname.toLowerCase()
    if (!hostname || hostname === 'localhost' || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.includes(':')) return null
    const labels = hostname.split('.').filter(Boolean)
    while (labels.length > 2 && (labels[0] === 'api' || labels[0] === 'www')) labels.shift()
    if (labels.length < 2) return null
    const vendor = labels[labels.length - 2].replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase()
    if (!vendor || ['OPENAI', 'OPENROUTER', 'OLLAMA'].includes(vendor)) return null
    return `${vendor}_API_KEY`
  } catch {
    return null
  }
}

export function vendorBaseUrlEnvName(baseUrl: string): string | null {
  const keyName = vendorApiKeyEnvName(baseUrl)
  return keyName ? keyName.replace(/_API_KEY$/, '_BASE_URL') : null
}
