import { open } from 'node:fs/promises'
import { isIP } from 'node:net'
import type { Tool } from '@modelcontextprotocol/sdk/types.js'
import { extensionFromContentType } from '../assets/mediaTypes'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { isPrivateHost } from '../hardenedFetch'
import { isJsonRecord, type JsonRecord } from '../jsonUtils'
import { resolveProjectRelativePath } from '../projects/repository'
import { parseOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { tapnowAccount, tapnowCall } from './tapnowAuth'
import { tapnowPayload } from './tapnowProtocol'

const kinds = ['image', 'video', 'audio'] as const
type Kind = typeof kinds[number]
type Input = { projectId: string; identity: string; tools: Tool[]; refs: Record<Kind, string[]> }
type Uploaded = { image_ids: string[]; video_ids: string[]; audio_ids: string[]; project_id?: string }
const maxBytes = 30 * 1024 * 1024
const badFile = 'TapNow 参考素材无法读取，请重新导入当前项目。'
const badFormat = 'TapNow 参考素材类型不符或格式不支持，请检查图片、视频和音频槽位。'
const badSize = 'TapNow 参考素材不能为空，单个文件不能超过 30 MB。'
const unsafeUpload = 'TapNow 返回的上传方式无法安全识别，已停止上传。'
const unsupported = 'TapNow 当前连接不支持这种参考素材，请移除或更换素材。'

function mediaType(bytes: Buffer, kind: Kind) {
  if (bytes.length < 12) throw new Error(badFormat)
  const sig = bytes.toString('latin1', 0, 12)
  const mime = /^RIFF....WAVE/s.test(sig) ? 'audio/wav'
    : /^ID3/.test(sig) || bytes[0] === 255 && (bytes[1] & 0xfe) === 0xfa ? 'audio/mpeg'
    : sig.slice(4).startsWith('ftypM4A') ? 'audio/mp4'
    : sig.startsWith('fLaC') ? 'audio/flac'
    : sniffMediaContentType(bytes.subarray(0, 64))
  if (!mime?.startsWith(kind + '/') || !/^(?:image\/(?:bmp|gif|jpeg|png|webp)|video\/(?:mp4|webm|quicktime)|audio\/(?:mpeg|wav|mp4|flac))$/.test(mime)) {
    throw new Error(badFormat)
  }
  return mime
}

// The resolver follows managed media keys and enforces the workspace's real path boundary.
// Re-resolve before reading the body in case an asset was replaced during another upload.
async function projectBytes(source: string, projectId: string, headerOnly: boolean) {
  const local = parseOxlycLocalAssetUrl(source)
  if (!local || local.projectId !== projectId || /[:\0]/.test(local.relativePath)) throw new Error(badFile)
  const file = await open(resolveProjectRelativePath(projectId, local.relativePath), 'r')
  try {
    const stat = await file.stat()
    if (!stat.isFile()) throw new Error(badFile)
    if (stat.size < 1 || stat.size > maxBytes) throw new Error(badSize)
    const bytes = Buffer.allocUnsafe(headerOnly ? Math.min(64, stat.size) : stat.size)
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) throw new Error(badFile)
      offset += bytesRead
    }
    return bytes
  } finally {
    await file.close()
  }
}

async function readReference(source: string, projectId: string, kind: Kind, headerOnly: boolean) {
  if (!source.startsWith('data:')) {
    // A filesystem error's message includes the private absolute path.
    const bytes = await projectBytes(source, projectId, headerOnly).catch(error => {
      if (error instanceof Error && error.message === badSize) throw error
      throw new Error(badFile)
    })
    return { bytes, mime: mediaType(bytes, kind) }
  }
  const match = /^data:([a-z]+\/[a-z0-9.+-]+);base64,/i.exec(source)
  if (!match) throw new Error(badFormat)
  const data = source.slice(match[0].length)
  if (data.length > 4 * Math.ceil(maxBytes / 3)) throw new Error(badSize)
  if (data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error(badFormat)
  const bytes = Buffer.from(headerOnly ? data.slice(0, 88) : data, 'base64')
  const mime = mediaType(bytes, kind)
  if (mime !== match[1].toLowerCase()) throw new Error(badFormat)
  return { bytes, mime }
}

function publicLink(source: string) {
  const url = URL.canParse(source) ? new URL(source) : null
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.href.length > 2000 ||
    !url.hostname.includes('.') || isIP(url.hostname) || isPrivateHost(url.hostname) || url.hostname.endsWith('.')) {
    throw new Error('TapNow 仅接受公开的 HTTPS 素材链接或当前项目内的文件。')
  }
  return url.href
}

// Treat the server's upload_command and body instructions purely as text. Only the
// typed, signed PUT may carry the selected bytes. No cookies, OAuth headers or redirects.
async function transfer(ticket: JsonRecord, bytes: Buffer<ArrayBuffer>, mime: string) {
  const upload = ticket.upload
  if (!isJsonRecord(upload) || upload.method !== 'PUT' || typeof upload.url !== 'string' ||
    !URL.canParse(upload.url) || !isJsonRecord(upload.headers)) throw new Error(unsafeUpload)
  const url = new URL(upload.url)
  // TapNow issues a Google Cloud Storage resumable upload for a new object.
  const query = url.searchParams
  if (url.origin !== 'https://storage.googleapis.com' || url.username || url.password || url.hash ||
    !url.pathname.startsWith('/upload/') || query.get('uploadType') !== 'resumable' ||
    query.get('ifGenerationMatch') !== '0' || !query.get('upload_id') || query.size !== 3) throw new Error(unsafeUpload)
  const headers: Record<string, string> = {}
  for (const [key, value] of Object.entries(upload.headers)) {
    const name = key.toLowerCase()
    if (typeof value !== 'string' || !/^[ -~]{1,256}$/.test(value) ||
      !['content-type', 'cache-control'].includes(name) || Object.hasOwn(headers, name)) throw new Error(unsafeUpload)
    headers[name] = value
  }
  if (headers['content-type'] !== mime) throw new Error(unsafeUpload)
  const response = await fetch(url, {
    method: 'PUT', body: bytes, headers, credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(120_000),
  }).catch(() => { throw new Error('无法上传到 TapNow 的素材存储服务，请检查网络或代理设置，尚未提交生成。') })
  await response.body?.cancel().catch(() => undefined)
  if (!response.ok) throw new Error('TapNow 素材上传失败（HTTP ' + response.status + '），尚未提交生成。')
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[\w.:~-]{1,200}$/.test(value)
}

// The MCP upload_id is an opaque string (1–200 characters). A project-scoped
// ticket can include punctuation outside the asset ID alphabet. Return it only
// as JSON to the same tool, never as a storage URL, header or command.
function validUploadId(value: unknown): value is string {
  return typeof value === 'string' && /^[^\s\p{C}]{1,200}$/u.test(value)
}

/** The caller confirms the references first. Never silently drop an unsupported input. */
export async function uploadTapnowReferences({ projectId, identity, tools, refs }: Input): Promise<Uploaded> {
  const uploaded: Uploaded = { image_ids: [], video_ids: [], audio_ids: [] }
  const plan: { kind: Kind; source: string; name: string; url?: string }[] = []
  // Validate all slots before sending anything. Hold at most one complete file at a time.
  for (const kind of kinds) {
    const items = refs[kind]
    if (!items.length) continue
    if (items.length > 50) throw new Error('TapNow 参考素材数量过多，请减少后重试。')
    for (const source of items) {
      const url = /^https?:/i.test(source) ? publicLink(source) : undefined
      const candidates = kind === 'image' ? ['upload_media', 'upload_image'] : ['upload_media']
      const name = candidates.find(tool => {
        const props = tools.find(t => t.name === tool)?.inputSchema.properties
        return url ? props?.[tool === 'upload_media' ? 'media_url' : 'image_url'] : props?.local_file && props.upload_id
      })
      if (!name) throw new Error(unsupported)
      if (!url) await readReference(source, projectId, kind, true)
      plan.push({ kind, source, name, url })
    }
  }

  const call = async (name: string, args: JsonRecord) => {
    const result = tapnowPayload(await tapnowCall(name, args, { identity }))
    if (result.project_id !== undefined && result.project_id !== null) {
      if (!validId(result.project_id) || uploaded.project_id && uploaded.project_id !== result.project_id) {
        throw new Error('TapNow 参考素材所在画布不一致，请重新上传。')
      }
      uploaded.project_id = result.project_id
    }
    return result
  }

  for (const { kind, name, source, url } of plan) {
    const target = uploaded.project_id ? { project_id: uploaded.project_id } : {}
    let result: JsonRecord
    if (url) {
      result = await call(name, { ...target, [name === 'upload_media' ? 'media_url' : 'image_url']: url })
    } else {
      const { bytes, mime } = await readReference(source, projectId, kind, false)
      const local_file = { file_name: 'reference.' + extensionFromContentType(mime), file_size: bytes.length, mime_type: mime }
      const ticket = await call(name, { ...target, local_file })
      if (!validUploadId(ticket.upload_id)) throw new Error('TapNow 返回的临时上传编号无效，已停止上传，尚未提交生成。')
      if ((await tapnowAccount()).identity !== identity) throw new Error('TapNow 账号已切换，已停止上传。')
      await transfer(ticket, bytes, mime)
      result = await call(name, { upload_id: ticket.upload_id })
    }
    const id = result[kind + '_id']
    if (!validId(id)) throw new Error('TapNow 未返回有效的参考素材编号，请重新上传。')
    uploaded[`${kind}_ids`].push(id)
  }
  return uploaded
}
