import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'

function hasBlobUrl(value: { url?: string; thumbnailUrl?: string } | undefined): boolean {
  return [value?.url, value?.thumbnailUrl].some(url => typeof url === 'string' && url.startsWith('blob:'))
}

export function assertWorkbenchProjectMediaUrlsPersistable({ id, payload }: WorkbenchProjectRecordV1): void {
  const canvases = new Set([payload.generationCanvas, ...(payload.generationCanvases ?? []).map(entry => entry.snapshot)])
  for (const canvas of canvases) {
    if (canvas.nodes.some(node => hasBlobUrl(node?.result) || (Array.isArray(node?.history) && node.history.some(hasBlobUrl)))) {
      throw new Error(`本地项目记录包含不可持久化图片地址：${id}`)
    }
  }
  for (const track of payload.timeline.tracks) {
    if (track.clips.some(clip => hasBlobUrl(clip as { url?: string }))) {
      throw new Error(`本地项目记录包含不可持久化图片地址：${id}`)
    }
  }
}
