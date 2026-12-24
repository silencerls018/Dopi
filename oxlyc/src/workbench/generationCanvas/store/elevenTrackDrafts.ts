import { record } from '../../../../electron/catalog/elevenLabsSchema'
import type { GenerationCanvasNode, GenerationCanvasSnapshot, GenerationNodeResult } from '../model/generationCanvasTypes'
import { canvasDraftAnchor, layoutCanvasDrafts } from './layoutCanvasDrafts'
import { detachBatchResults } from './nodeRunUpdates'

const stemNames = { vocals: '人声', instrumental: '伴奏', drums: '鼓', bass: '贝斯', guitar: '吉他', piano: '钢琴', other: '其他乐器' }
const soundtrackNames = { sfx: '音效', effects: '音效', soundeffects: '音效', music: '配乐', soundtrack: '配乐' }

/** Plan the same named audio strips in the originating scene, even if another scene is now visible. */
export function elevenTrackDrafts(
  parent: GenerationCanvasNode, result: GenerationNodeResult,
  scene: Pick<GenerationCanvasSnapshot, 'nodes' | 'groups'>, useViewport: boolean,
) {
  const raw = record(result.raw)
  const separate = raw.elevenLabsMode === 'video_music' && raw.separateTracks === true
  if (!separate && raw.elevenLabsMode !== 'stems') return []
  const names = Object.entries(separate ? soundtrackNames : stemNames)
  const delivered = new Set(scene.nodes.map(node => node.meta?.stemResultId))
  const drafts = detachBatchResults(result).batch.flatMap((track, index) => {
    if (track.type !== 'audio' || !track.url || delivered.has(track.id)) return []
    delivered.add(track.id)
    const file = track.assetName || `音轨 ${index + 1}`
    const words = file.toLowerCase().replace(/\.[^.]+$/, '').split(/[-_. ]/)
    const title = names.find(([key]) => words.includes(key))?.[1] || file
    return [{ kind: 'asset' as const, title, categoryId: parent.categoryId, result: track,
      meta: { stemSourceNodeId: parent.id, stemResultId: track.id } }]
  })
  const positions = layoutCanvasDrafts(drafts, scene.nodes, { anchor: canvasDraftAnchor(parent), groups: scene.groups, useViewport })
  return drafts.map((draft, index) => ({ ...draft, position: positions[index] }))
}
