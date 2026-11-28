import fs from 'node:fs'
import path from 'node:path'
import { absolutePathFromLocalAssetUrlAnyProject } from '../assets/localAssetFile'
import { probeMediaMetadata, type MediaProbeMetadata } from '../export/mediaProbe'

export type MediaAssetInfo = MediaProbeMetadata & {
  fileSizeBytes: number
  format: string
}

const probeCache = new Map<string, Promise<MediaAssetInfo>>()

function resolveMediaPath(rawUrl: string): string | null {
  if (rawUrl.startsWith('oxlyc-local://')) return absolutePathFromLocalAssetUrlAnyProject(rawUrl)
  if (path.isAbsolute(rawUrl) && fs.existsSync(rawUrl)) return rawUrl
  return null
}

function displayFormat(filePath: string, metadata: MediaProbeMetadata): string {
  const extension = path.extname(filePath).replace(/^\./, '').trim().toUpperCase()
  if (extension) return extension === 'JPEG' ? 'JPG' : extension
  return String(metadata.videoCodec || metadata.formatName || 'UNKNOWN').toUpperCase()
}

export async function readMediaAssetInfo(payload: { url?: unknown }): Promise<MediaAssetInfo> {
  const rawUrl = typeof payload?.url === 'string' ? payload.url.trim() : ''
  const filePath = resolveMediaPath(rawUrl)
  if (!filePath) throw new Error('素材不是可读取的本地文件')
  const stat = fs.statSync(filePath)
  const cacheKey = `${filePath}:${stat.size}:${stat.mtimeMs}`
  const existing = probeCache.get(cacheKey)
  if (existing) return existing
  const pending = probeMediaMetadata(filePath).then((metadata) => ({
    ...metadata,
    fileSizeBytes: stat.size,
    format: displayFormat(filePath, metadata),
  }))
  probeCache.set(cacheKey, pending)
  try {
    return await pending
  } catch (error) {
    probeCache.delete(cacheKey)
    throw error
  }
}
