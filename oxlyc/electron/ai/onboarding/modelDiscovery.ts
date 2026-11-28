import type { AiSdkProviderKind } from '../../catalog/types'
import { savedVendorConnection } from './savedVendorConnection'
import { parseModelListResponse } from './modelListResponse'
import { cacheModelMetadata, parseModelListMetadata, type ModelListMetadata } from '../../providerAdapter/modelListMetadata'
import { completeApimartImage25Schema } from '../../providerAdapter/apimartImage25Schema'
import { apimartModelsMetadataUrl, isApimartEndpoint } from '../../providerAdapter/apimartEndpoint'
import { describeIllegalHeader, findIllegalHeader } from '../../jsonUtils'

export type ModelDiscoveryResult = { ok: true; models: string[]; metadata?: ModelListMetadata[]; nextCursor?: string }
  | { ok: false; status?: number; error: string }
const record = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
const MAX_BYTES = 8 * 1024 * 1024
class ModelListHttpError extends Error {
  constructor(readonly status: number) { super(`读取模型目录失败（HTTP ${status}）。请检查凭证、权限和接入地址。`) }
}

/** A continuation can only revisit the same model-list resource, never another origin/path. */
export function modelListPageUrl(raw: string, resource: string): string {
  const root = new URL(resource), url = new URL(raw, root)
  if (url.origin !== root.origin || url.pathname !== root.pathname || url.username || url.password || url.hash)
    throw new Error('模型目录的分页地址无效，已保留原列表。')
  return url.toString()
}

async function readPage(url: string, headers: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(url, { method: 'GET', headers, signal, redirect: 'error' }).catch(async error => {
    const { describeNetworkError } = await import('../../systemProxy')
    throw new Error(signal.aborted ? '读取模型目录超时，请重试。' : describeNetworkError(error))
  })
  if (!response.ok) { await response.body?.cancel(); throw new ModelListHttpError(response.status) }
  if (Number(response.headers.get('content-length')) > MAX_BYTES) { await response.body?.cancel(); throw new Error('模型目录响应过大。') }
  const chunks: Uint8Array[] = [], reader = response.body?.getReader()
  let size = 0
  if (!reader) throw new Error('模型目录响应为空。')
  while (true) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > MAX_BYTES) { await reader.cancel(); throw new Error('模型目录响应过大。') }
    chunks.push(value)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new Error('返回的不是模型目录，请检查接入地址。') }
  const body = record(json)
  if (body.error || body.success === false || (body.code != null && ![0, 200, '0', '200'].includes(body.code as number)))
    throw new Error('模型目录接口拒绝了请求，请检查凭证和权限。')
  return { text, body }
}

export async function fetchModelList(providerKind: AiSdkProviderKind, baseUrl: string, headers: Record<string, string>, signal: AbortSignal, cursor?: string, queryAuth?: { name: string; value: string }): Promise<ModelDiscoveryResult> {
  const root = (baseUrl || (providerKind === 'anthropic' ? 'https://api.anthropic.com' : '')).replace(/\/+$/, '')
  const candidates = providerKind === 'anthropic'
    ? [`${root.replace(/\/v1$/, '')}/v1/models`]
    : [...new Set([`${root}/models`, `${root}/v1/models`])]
  if (isApimartEndpoint(root)) candidates.unshift(apimartModelsMetadataUrl(root))
  // Bailian lists its native catalog separately from its OpenAI-compatible inference path.
  const host = new URL(root).hostname
  const dashscope = ['dashscope.aliyuncs.com', 'dashscope-intl.aliyuncs.com', 'cn-hongkong.dashscope.aliyuncs.com'].includes(host) || /^[\w-]+\.[\w-]+\.maas\.aliyuncs\.com$/.test(host)
  if (dashscope) candidates.unshift(`${new URL(root).origin}/api/v1/models?page_no=1&page_size=100`)
  if (cursor) {
    const resource = candidates.find(candidate => { try { modelListPageUrl(cursor, candidate); return true } catch { return false } })
    if (!resource) return { ok: false, error: '模型目录的分页地址无效。' }
    candidates.splice(0, candidates.length, modelListPageUrl(cursor, resource))
  }
  let lastError = '拉取不到模型列表', empty = false, status: number | undefined
  for (const url of candidates) {
    if (signal.aborted) break
    try {
      const destination = new URL(url)
      if (queryAuth) destination.searchParams.set(queryAuth.name, queryAuth.value)
      const { text, body } = await readPage(destination.toString(), headers, signal)
      const output = record(body.output), native = dashscope && new URL(url).pathname === '/api/v1/models'
      const nativeModels = native && Array.isArray(output.models) ? output.models.map(record) : undefined
      const models = nativeModels ? nativeModels.flatMap(m => typeof m.model === 'string' && m.model.trim() ? [m.model.trim()] : []) : parseModelListResponse(text)
      if (models === null) throw new Error('返回的不是模型目录，请检查接入地址。')
      let nextCursor: string | undefined
      if (nativeModels) {
        const page = Number(output.page_no), size = Number(output.page_size), total = Number(output.total)
        if (![page, size, total].every(Number.isSafeInteger) || page < 1 || size < 1 || total < 0) throw new Error('百炼模型目录分页信息不完整。')
        if (page * size < total) { const next = new URL(url); next.searchParams.set('page_no', String(page + 1)); nextCursor = next.toString() }
      } else if (body.has_more === true) {
        if (typeof body.last_id !== 'string' || !body.last_id) throw new Error('模型目录分页信息不完整。')
        const next = new URL(url); next.searchParams.set('after_id', body.last_id); nextCursor = next.toString()
      } else if (typeof body.next === 'string' && body.next) nextCursor = modelListPageUrl(body.next, url)
      if (nextCursor && queryAuth) { const next = new URL(nextCursor); next.searchParams.delete(queryAuth.name); nextCursor = next.toString() }
      if (nextCursor === url) throw new Error('模型目录重复返回相同分页。')
      if (!models.length && !nextCursor) { empty = true; continue }
      const nativeMetadata: ModelListMetadata[] | undefined = nativeModels?.flatMap(m => {
        if (typeof m.model !== 'string') return []
        const modalities = record(m.inference_metadata).response_modality
        const values = Array.isArray(modalities) ? modalities : []
        const category = values.includes('Video') ? 'video' : values.includes('Image') ? 'image' : values.includes('Audio') ? 'audio' : values.includes('Text') ? 'text' : undefined
        return [{ id: m.model.trim(), category }]
      })
      const metadata = (nativeMetadata || parseModelListMetadata(text)).map(item => isApimartEndpoint(root) ? completeApimartImage25Schema(item) : item)
        .filter(item => item.category || item.parameters || item.reasoningEfforts)
      if (metadata.length) cacheModelMetadata(root, metadata, Boolean(cursor))
      return { ok: true, models: [...new Set(models)], ...(metadata.length ? { metadata } : {}), ...(nextCursor ? { nextCursor } : {}) }
    } catch (error) {
      lastError = error instanceof Error ? error.message : '无法读取模型目录。'
      status = error instanceof ModelListHttpError ? error.status : undefined
      if (queryAuth?.value) for (const value of [queryAuth.value, encodeURIComponent(queryAuth.value)]) lastError = lastError.split(value).join('[redacted]')
    }
  }
  if (signal.aborted) return { ok: false, error: '读取模型目录超时，请重试。' }
  return empty ? { ok: true, models: [] } : { ok: false, ...(status ? { status } : {}), error: lastError }
}

/** Native catalogs differ from OpenAI's /models. Credentials stay paired with saved URLs. */
export async function discoverSavedVendorModels(vendorKey: string, cursor?: string, signal = AbortSignal.timeout(20_000)): Promise<ModelDiscoveryResult> {
  try {
    const connection = savedVendorConnection(vendorKey), before = JSON.stringify(connection)
    const root = connection.baseUrl.replace(/\/+$/, '')
    const headers: Record<string, string> = { ...connection.headers }
    const authHeader = connection.authHeader || (connection.providerKind === 'anthropic' ? 'x-api-key' : 'authorization')
    if (connection.apiKey && connection.authType !== 'none' && connection.authType !== 'query')
      headers[authHeader] = connection.authType === 'x-api-key' || authHeader.toLowerCase() === 'x-api-key' ? connection.apiKey : `Bearer ${connection.apiKey}`
    if (connection.providerKind === 'anthropic') headers['anthropic-version'] = '2023-06-01'
    const illegal = findIllegalHeader(headers)
    if (illegal) throw new Error(describeIllegalHeader(illegal).message)
    let result: ModelDiscoveryResult
    if (root === 'https://api.kie.ai') {
      // Public catalog used by KIE's official market. It does not prove account access.
      if (cursor) throw new Error('KIE 目录不使用分页。')
      const { text } = await readPage(`${root}/api/v1/playground/model-paths`, {}, signal)
      const models = parseModelListResponse(text)
      if (!models) throw new Error('KIE 目录格式已变化，已保留原列表。')
      result = { ok: true, models: [...new Set(models)] }
    } else if (root === 'https://api.replicate.com/v1') {
      const resource = `${root}/models`, url = cursor ? modelListPageUrl(cursor, resource) : resource
      const { body } = await readPage(url, headers, signal)
      if (!Array.isArray(body.results)) throw new Error('Replicate 目录格式异常。')
      const models = body.results.flatMap(item => {
        const m = record(item)
        return typeof m.owner === 'string' && typeof m.name === 'string' && /^[\w-]+$/.test(m.owner) && /^[\w.-]+$/.test(m.name) ? [`${m.owner}/${m.name}`] : []
      })
      const nextCursor = typeof body.next === 'string' && body.next ? modelListPageUrl(body.next, resource) : undefined
      if (nextCursor === url) throw new Error('Replicate 目录重复返回相同分页。')
      result = { ok: true, models: [...new Set(models)], ...(nextCursor ? { nextCursor } : {}) }
    } else result = await fetchModelList(connection.providerKind, root, headers, signal, cursor,
      connection.authType === 'query' && connection.apiKey ? { name: connection.authQueryParam || 'key', value: connection.apiKey } : undefined)
    if (JSON.stringify(savedVendorConnection(vendorKey)) !== before) throw new Error('连接配置已更改，请重新刷新模型。')
    return result
  } catch (error) { return { ok: false, ...(error instanceof ModelListHttpError ? { status: error.status } : {}), error: error instanceof Error ? error.message : '读取模型目录失败。' } }
}
