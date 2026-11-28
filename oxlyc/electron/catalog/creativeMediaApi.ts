import fs from 'node:fs'
import { hardenedFetch } from '../hardenedFetch'
import { contentTypeFromPath } from '../assets/assetPaths'
import { cliRecord as rec } from './mediaCliContract'
import { creativeKeyForScope, requireCreativeIdentity } from './creativeMediaService'
import { safeMediaCliError } from './mediaCliProcess'
import type { CreativeJob } from './creativeMediaJobStore'

export function assertCreativeGenerationAllowed() {
  if (process.env.OXLYC_MEDIA_CLI_NO_GENERATION === '1' || process.env.OXLYC_CREATIVE_MEDIA_NO_GENERATION === '1') throw new Error('当前验证环境禁止提交生成任务。')
}
export async function sekoRequest(job: CreativeJob, endpoint: string, body?: unknown) {
  await requireCreativeIdentity('seko', job.scope)
  if (body !== undefined) assertCreativeGenerationAllowed()
  const key = creativeKeyForScope('seko', job.scope)
  const result = await hardenedFetch(`https://seko.sensetime.com/seko-api/openapi/v1/${endpoint}`, {
    method: body === undefined ? 'GET' : 'POST', headers: { 'Seko-API-Key': key, 'Content-Type': 'application/json' },
    body, timeoutMs: 60_000, maxBytes: 4 * 1024 * 1024, allowRedirect: false,
  })
  const value = rec(JSON.parse(result.bytes.toString('utf8')))
  if (value.code !== 200) throw new Error(safeMediaCliError(String(value.msg || 'Seko 请求未成功。').replaceAll(key, '[redacted]')))
  return rec(value.data)
}
export function skyworkBody(prompt: string, values: Record<string, unknown>, sourcePaths: string[]) {
  const resolution = String(values.resolution || '2K'), aspect_ratio = String(values.aspect_ratio || '1:1')
  if (!sourcePaths.length) return { endpoint: 'create', body: { title: prompt.slice(0, 60), content: prompt, style: { aspect_ratio }, options: { resolution }, source_platform: '' } }
  const source_images = sourcePaths.map(file => {
    const mime_type = contentTypeFromPath(file)
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(mime_type) || fs.statSync(file).size > 20 * 1024 * 1024) throw new Error('图片编辑目前支持不超过 20 MB 的 PNG、JPEG 或 WebP 原图。')
    return { base64: fs.readFileSync(file).toString('base64'), mime_type }
  })
  return { endpoint: 'update', body: { file_id: 'from-local', operations: [{ action: 'edit', prompt, source_images, resolution, aspect_ratio }], source_platform: '' } }
}
export function parseSkyworkSse(text: string) {
  let result: Record<string, unknown> | undefined
  for (const block of text.replace(/\r\n/g, '\n').split(/\n\n/)) {
    const lines = block.split('\n'), event = lines.find(line => line.startsWith('event:'))?.slice(6).trim()
    const payload = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n')
    if (!payload || !['success', 'error'].includes(event || '')) continue
    const data = rec(JSON.parse(payload))
    if (event === 'error') throw new Error(safeMediaCliError(data.message || '天工图片生成失败。'))
    result = data
  }
  if (typeof result?.file_url !== 'string' || !result.file_url) throw new Error('天工连接结束但未返回图片结果；请查看官网记录，不会自动重新生成。')
  return result.file_url
}
export async function submitSkywork(job: CreativeJob, values: Record<string, unknown>, paths: string[]) {
  const { endpoint, body } = skyworkBody(job.prompt, values, paths)
  await requireCreativeIdentity('skywork', job.scope); assertCreativeGenerationAllowed()
  const key = creativeKeyForScope('skywork', job.scope)
  const response = await hardenedFetch(`https://api-tools.skywork.ai/theme-gateway/api/sse/image/${endpoint}`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body, timeoutMs: 300_000, maxBytes: 4 * 1024 * 1024, allowRedirect: false,
  })
  try { return parseSkyworkSse(response.bytes.toString('utf8')) }
  catch (error) {
    // A provider message can echo the credential; do not attach its unsanitized cause.
    // eslint-disable-next-line preserve-caught-error
    throw new Error(safeMediaCliError(error).replaceAll(key, '[redacted]'))
  }
}
