// Pure cover selection shared by main and renderer. No Electron/Node runtime imports.
export type ProjectCover = {
  /** 可直接 `<img>` 渲染的封面 URL（最多 max 个）。 */
  imageUrls: string[]
  /** imageUrls 为空时的兜底：首个视频结果的 url（卡片用 `<video>` 首帧渲染）。 */
  videoUrl?: string
}

export function deriveProjectCoverFromNodes(nodes: unknown, max = 4): ProjectCover {
  // 降级：非数组（undefined / null / 残缺记录）→ 空标记，不崩。
  if (!Array.isArray(nodes)) return { imageUrls: [] }
  const imageUrls: string[] = []
  let videoUrl: string | undefined
  for (const node of nodes) {
    if (imageUrls.length >= max) break
    // 脏数据健壮：数组里混入 null / 非对象节点时跳过，不读 .result 触发崩溃。
    if (!node || typeof node !== 'object') continue
    const result = (node as { result?: { type?: unknown; url?: unknown; thumbnailUrl?: unknown } }).result
    if (!result || typeof result !== 'object') continue
    const type = typeof result.type === 'string' ? result.type : ''
    const url = typeof result.url === 'string' ? result.url : ''
    const thumbnailUrl = typeof result.thumbnailUrl === 'string' ? result.thumbnailUrl : ''
    const imageCandidate =
      type === 'image'
        ? url || thumbnailUrl
        : type === 'video' || type === 'model3d'
          ? thumbnailUrl
          : type === 'text' || type === 'audio'
            ? ''
            : url || thumbnailUrl
    // 过短 url（length <= 4）视为脏值过滤——与旧派生语义一致。
    if (imageCandidate.length > 4) {
      imageUrls.push(imageCandidate)
      continue
    }
    if (!videoUrl && type === 'video' && url.length > 4) videoUrl = url
  }
  return videoUrl ? { imageUrls, videoUrl } : { imageUrls }
}

export function deriveProjectCoverFromRaw(raw: unknown, max = 4): ProjectCover {
  if (!raw || typeof raw !== 'object') return { imageUrls: [] }
  const r = raw as Record<string, unknown>
  const payload = r.payload
  const gc = (payload && typeof payload === 'object' ? (payload as Record<string, unknown>).generationCanvas : undefined) ?? r.generationCanvas
  const nodes = (gc as { nodes?: unknown } | undefined)?.nodes
  return deriveProjectCoverFromNodes(nodes, max)
}
