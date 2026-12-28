import { createHash } from 'node:crypto'
import type { CoreUserMessage } from 'ai'
import { modelProviderKind } from '../ai/astraPolicy'
import type { BuildAiSdkModelInput } from '../ai/buildAiSdkModel'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { readCatalog } from '../catalog/catalogStore'
import { configuredCatalogVendor, textApiSelection } from '../catalog/generalApiRuntime'
import { hasMusicAnalysisCredential, musicCredentials, readMusicSettings } from '../music/musicSettings'
import { readProjectRoleProfiles, readRoleApiSettings } from '../roles/roleProfileStore'
import { sanitizeCanvasAttachments, type CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { catalogDramaApiId, type DramaExecutionApiChoice } from '../shared/dramaExecution'
import { dramaBotConnections } from './executionBotApis'
import { readDramaReferenceImage } from './draftReference'

export type PrivateConnection = {
  source: 'role' | 'music' | 'bot'
  owner: string
  name: string
  model: string
  endpoint: string
  protocol: string
  reason?: string
  credentials?: () => string
}

function privateId(row: PrivateConnection) {
  return JSON.stringify([row.source, row.owner, row.model, createHash('sha256').update(JSON.stringify([row.endpoint, row.protocol])).digest('hex')])
}

async function privateConnections(projectId: string, root: string): Promise<PrivateConnection[]> {
  const result: PrivateConnection[] = []
  for (const role of readProjectRoleProfiles(projectId)) {
    const settings = await readRoleApiSettings(projectId, role.id)
    if (settings.apiMode !== 'custom') continue
    const { customApiBaseUrl: endpoint, customApiModel: model, customApiKey: apiKey, customApiType: protocol } = settings
    if (!apiKey.trim() || protocol === 'codex-login') continue
    result.push({ source: 'role', owner: role.id, name: '项目角色 · ' + role.name, endpoint, model, protocol,
      credentials: () => apiKey })
  }
  const music = readMusicSettings()
  if (music.analysisApiMode === 'custom') {
    const row: PrivateConnection = { source: 'music', owner: 'analysis', name: '音乐工作台 · 文本分析',
      model: music.analysisModel, endpoint: music.analysisBaseUrl, protocol: music.analysisApiType }
    try {
      const credentials = musicCredentials('analysis')
      row.endpoint = credentials.endpoint.replace(/\/(?:messages|responses|chat\/completions)$/, '')
      if (credentials.apiKey.trim()) row.credentials = () => credentials.apiKey
    } catch {
      if (hasMusicAnalysisCredential()) row.reason = '请补全音乐分析 API 设置'
    }
    if (row.credentials || row.reason) result.push(row)
  }
  return [...result, ...dramaBotConnections(root)]
}

function connectionReason(row: PrivateConnection) {
  if (row.reason) return row.reason
  if (!row.model) return '待选择模型'
  if (!row.endpoint && row.protocol !== 'anthropic') return '待填写 API 地址'
  if (row.endpoint) {
    try {
      const url = new URL(row.endpoint)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) return 'API 地址不支持'
    } catch { return 'API 地址格式不正确' }
  }
  if (!['openai-compatible', 'openai-responses', 'anthropic'].includes(row.protocol)) return '连接协议不支持独立文本调用'
  try { modelProviderKind(row.protocol as BuildAiSdkModelInput['kind'], row.model) } catch { return '模型与连接协议不匹配' }
  return row.credentials ? undefined : '待填写密钥'
}

export async function listDramaExecutionApis(projectId: string, root: string): Promise<DramaExecutionApiChoice[]> {
  const catalog = readCatalog()
  const reasons = { 'missing-key': '待填写密钥', 'missing-url': '待填写 API 地址', disabled: '连接或模型已停用',
    'invalid-protocol': '模型与连接协议不匹配', 'compatibility-disabled': '账号文本兼容模式已关闭' }
  const choices: DramaExecutionApiChoice[] = textApiSelection(catalog, { includeConfiguredBridges: true }).choices.filter(row => row.configured).map(row => ({
    ...row, source: 'catalog', id: catalogDramaApiId(row.vendorKey, row.modelKey),
    modelAlias: catalog.models.find(m => m.vendorKey === row.vendorKey && m.modelKey === row.modelKey)?.modelAlias || row.modelKey,
    reason: row.reason && reasons[row.reason],
  }))
  const withModels = new Set(catalog.models.map(row => row.vendorKey))
  for (const vendor of catalog.vendors) {
    if (withModels.has(vendor.key) || !configuredCatalogVendor(catalog, vendor.key)) continue
    choices.push({ source: 'catalog', id: catalogDramaApiId(vendor.key, ''), label: vendor.name,
      vendorKey: vendor.key, available: false, reason: vendor.enabled ? '待选择文本模型' : '连接已停用' })
  }
  for (const row of await privateConnections(projectId, root)) {
    const reason = connectionReason(row)
    choices.push({ id: privateId(row), source: row.source, label: row.name + (row.model ? ' · ' + row.model : ''),
      available: !reason, reason })
  }
  return choices
}

// SDK errors may carry private request bodies. Keep only the HTTP status in diagnostics.
function privateApiError(error: unknown): Error {
  const status = (error as { statusCode?: unknown })?.statusCode
  const cause = typeof status === 'number' ? { statusCode: status } : undefined
  if (status === 401 || status === 403) return new Error('拆解 API 拒绝认证，请检查此连接的密钥和模型权限。', { cause })
  if (status === 429) return new Error('拆解 API 达到速率或额度限制，请稍后续做或更换连接。', { cause })
  return new Error('拆解 API 未返回可用文本，请检查该连接及其模型后续做。', { cause })
}

export async function runPrivateDramaApi(projectId: string, root: string, id: string, prompt: string,
  attachments: CanvasAssistantAttachment[] | undefined, signal: AbortSignal): Promise<string> {
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 1_000_000) throw new Error('拆解请求内容无效')
  signal.throwIfAborted()
  const row = (await privateConnections(projectId, root)).find(item => privateId(item) === id)
  signal.throwIfAborted()
  if (!row) throw new Error('选定的 API 连接或模型已变更，请重新选择。')
  const reason = connectionReason(row)
  if (reason || !row.credentials) throw new Error(reason || 'API 凭证不可用')
  const content: Exclude<CoreUserMessage['content'], string> = [{ type: 'text', text: prompt }]
  for (const attachment of sanitizeCanvasAttachments(attachments)) {
    const bytes = await readDramaReferenceImage(root, projectId, attachment, signal)
    const mimeType = sniffMediaContentType(bytes.subarray(0, 1024))
    if (!mimeType?.startsWith('image/') || mimeType === 'image/svg+xml') throw new Error('参考图格式不支持')
    content.push({ type: 'image', image: bytes, mimeType })
  }
  const [{ generateText }, { buildAiSdkModel }] = await Promise.all([import('ai'), import('../ai/buildAiSdkModel')])
  signal.throwIfAborted()
  const model = buildAiSdkModel({ baseURL: row.endpoint, modelId: row.model, apiKey: row.credentials(),
    kind: row.protocol as BuildAiSdkModelInput['kind'] })
  try {
    const result = await generateText({ model, messages: [{ role: 'user', content }], abortSignal: signal, maxRetries: 0 })
    if (!result.text?.trim()) throw new Error('empty')
    return result.text
  } catch (error) {
    signal.throwIfAborted()
    throw privateApiError(error)
  }
}
