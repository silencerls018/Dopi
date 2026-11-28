import type { TimelineClip, TimelineState } from './timelineTypes'

/**
 * 删画布节点 → 时间轴对账：移除所有 sourceNodeId 命中的 clip（跨轨、含同节点的多个产物）。
 * 根因（P2，数据一致性）：clip 创建时把节点 result 的 url/thumbnailUrl 快照冻结，无 node→clip 同步；
 * 画布删了节点后时间轴仍引用「已不存在/过期素材」，导出会渲染悬空帧。此处按 sourceNodeId 单向对账，
 * 让「画布删了的节点，时间轴不再放它的旧产物」。无命中返回原引用 → store 据此跳过 persistRevision 自增。
 */
export function removeClipsBySourceNodeIds(timeline: TimelineState, nodeIds: readonly string[]): TimelineState {
  const idSet = new Set(nodeIds.map((id) => String(id || '').trim()).filter(Boolean))
  if (idSet.size === 0) return timeline
  let removed = false
  const tracks = timeline.tracks.map((track) => {
    const nextClips = track.clips.filter((clip) => !idSet.has(clip.sourceNodeId))
    if (nextClips.length === track.clips.length) return track
    removed = true
    return { ...track, clips: nextClips }
  })
  return removed ? { ...timeline, tracks } : timeline
}

/**
 * 把某源节点的所有 clip 过一遍 transform（C0 回填闸的时间轴侧；transform 自身不感知邻居）。
 * 通用、不依赖生成层：transform 由调用方注入（如「应用重生成产物」）。
 * 应用后防与下一片重叠——超出则按 resizeClipEdge 同模型收回可见长度（video/audio 加 offsetEnd，image 缩 frameCount），
 * 保证「位置不变（startFrame 不动）」的同时不踩到邻片。
 */
export function updateClipsBySourceNodeId(
  timeline: TimelineState,
  nodeId: string,
  transform: (clip: TimelineClip) => TimelineClip,
): TimelineState {
  const id = String(nodeId || '').trim()
  if (!id) return timeline
  let changed = false
  const tracks = timeline.tracks.map((track) => {
    let trackChanged = false
    const clips = track.clips.map((clip, index) => {
      if (clip.sourceNodeId !== id) return clip
      let next = transform(clip)
      const after = track.clips[index + 1]
      if (after && next.endFrame > after.startFrame) {
        const maxVisible = Math.max(1, after.startFrame - next.startFrame)
        const curVisible = next.endFrame - next.startFrame
        if (curVisible > maxVisible) {
          const cut = curVisible - maxVisible
          next = {
            ...next,
            endFrame: next.startFrame + maxVisible,
            offsetEndFrame: (next.type === 'video' || next.type === 'audio') ? next.offsetEndFrame + cut : next.offsetEndFrame,
            frameCount: next.type === 'image' ? maxVisible : next.frameCount,
          }
        }
      }
      if (next !== clip) trackChanged = true
      return next
    })
    if (!trackChanged) return track
    changed = true
    return { ...track, clips }
  })
  return changed ? { ...timeline, tracks } : timeline
}
