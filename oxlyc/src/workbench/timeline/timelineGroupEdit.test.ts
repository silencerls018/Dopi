import { describe, it, expect } from 'vitest'
import type { TimelineClip, TimelineState } from './timelineTypes'
import { removeClipsBySourceNodeIds } from './timelineEdit'

function clip(id: string, start: number, end: number, type: TimelineClip['type'] = 'image'): TimelineClip {
  return {
    id, type, sourceNodeId: `node-${id}`, label: id,
    startFrame: start, endFrame: end, frameCount: end - start,
    offsetStartFrame: 0, offsetEndFrame: 0,
  }
}

function timeline(imageClips: TimelineClip[], videoClips: TimelineClip[] = []): TimelineState {
  return {
    version: 1, fps: 30, scale: 1, playheadFrame: 0,
    textClips: [],
    tracks: [
      { id: 'imageTrack', type: 'image', label: '图片轨', clips: imageClips },
      { id: 'videoTrack', type: 'video', label: '媒体轨', clips: videoClips },
    ],
  }
}

describe('removeClipsBySourceNodeIds', () => {
  // clip() 的 sourceNodeId = node-<id>，据此构造删节点对账场景
  it('删画布节点 → 移除时间轴上所有引用该 sourceNodeId 的 clip（跨轨、含同节点多产物）', () => {
    const keep = clip('keep', 0, 30) // sourceNodeId=node-keep
    // 同一节点 node-x 的两段产物，分别落图片轨/媒体轨
    const xImg = { ...clip('x-img', 40, 70), sourceNodeId: 'node-x' }
    const xVid = { ...clip('x-vid', 0, 50, 'video'), sourceNodeId: 'node-x' }
    const t = timeline([keep, xImg], [xVid])
    const next = removeClipsBySourceNodeIds(t, ['node-x'])
    expect(next.tracks[0].clips.map((c) => c.id)).toEqual(['keep'])
    expect(next.tracks[1].clips.map((c) => c.id)).toEqual([])
  })

  it('批量删多个节点', () => {
    const a = { ...clip('a', 0, 30), sourceNodeId: 'node-a' }
    const b = { ...clip('b', 40, 70), sourceNodeId: 'node-b' }
    const c = { ...clip('c', 80, 110), sourceNodeId: 'node-c' }
    const t = timeline([a, b, c])
    const next = removeClipsBySourceNodeIds(t, ['node-a', 'node-c'])
    expect(next.tracks[0].clips.map((cl) => cl.id)).toEqual(['b'])
  })

  it('无匹配节点时原样返回（引用不变，store 据此跳过 persistRevision 自增）', () => {
    const t = timeline([clip('a', 0, 30)])
    expect(removeClipsBySourceNodeIds(t, ['node-missing'])).toBe(t)
  })

  it('空 nodeIds 原样返回（引用不变）', () => {
    const t = timeline([clip('a', 0, 30)])
    expect(removeClipsBySourceNodeIds(t, [])).toBe(t)
  })
})
