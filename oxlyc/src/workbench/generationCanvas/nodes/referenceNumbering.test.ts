import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  orderedReferenceImageUrls,
  referenceNumberingToMentions,
  resolveReferenceNumbering,
  usesArchetypeMentionLabels,
} from './referenceNumbering'
import { currentMentionReferences } from './mentionCandidates'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildArchetypeInputParams, orderedSentImageReferenceUrls } from './controls/archetypeMeta'
import { getArchetypeById } from '../../../config/modelArchetypes'

/**
 * 参考编号的**单一真相源**回归（2026-11-01）。
 *
 * 钉死的三件事：
 *   ① 面板顺序 = 编号顺序 = 发送顺序（面板①必须是请求里的 @图1）。
 *   ② 措辞跟档案走：6home 全链路说「图1 / 音频1」；其余档案一字不变（回落通用措辞）。
 *   ③ 只针对 6home：尾帧占位边（lastFrameToImageRef）那类档案才按面板顺序重排发送数组。
 */

const U1 = 'oxlyc-local://asset/u1.png'
const U2 = 'oxlyc-local://asset/u2.png'
const TAIL = 'oxlyc-local://asset/tail.png'
const AUDIO = 'oxlyc-local://asset/a1.mp3'

function sixhomeNode(meta: Record<string, unknown>): GenerationCanvasNode {
  return {
    id: 'target', kind: 'video', title: '镜头', position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots',
    meta: { archetype: { id: 'sixhome-video', modeId: 'reference' }, ...meta },
  } as unknown as GenerationCanvasNode
}

function imageSource(id: string, url: string): GenerationCanvasNode {
  return {
    id, kind: 'image', title: id, position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots',
    result: { id: `${id}-r`, type: 'image', url, createdAt: 1 },
  } as unknown as GenerationCanvasNode
}

describe('resolveReferenceNumbering — 6home 编号与措辞', () => {
  it('两张图 + 一条音频：图1 / 图2 / 音频1（与提示词里的 @图1 / @音频1 同一套措辞）', () => {
    const target = sixhomeNode({ referenceImageUrls: [U1, U2], referenceAudioUrls: [AUDIO] })
    const entries = resolveReferenceNumbering(target, [target], [])
    expect(entries.map((entry) => entry.token)).toEqual(['图1', '图2', '音频1'])
    expect(entries.map((entry) => entry.url)).toEqual([U1, U2, AUDIO])
    expect(entries.map((entry) => entry.kind)).toEqual(['image', 'image', 'audio'])
  })

  it('档案声明的措辞随参考一起带出去（chip / @候选据此显示「图1」）', () => {
    const target = sixhomeNode({ referenceImageUrls: [U1], referenceAudioUrls: [AUDIO] })
    const mentions = referenceNumberingToMentions(resolveReferenceNumbering(target, [target], []))
    expect(mentions).toEqual([
      { url: U1, kind: 'image', index: 1, label: '图' },
      { url: AUDIO, kind: 'audio', index: 1, label: '音频' },
    ])
  })

  it('没有档案措辞的节点不带 label（消费方回落通用 i18n，其余档案行为不变）', () => {
    const target = {
      id: 'target', kind: 'video', title: '镜头', position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots',
      meta: { archetype: { id: 'seedance-2', modeId: 'omni' }, referenceImageUrls: [U1] },
    } as unknown as GenerationCanvasNode
    const mentions = referenceNumberingToMentions(resolveReferenceNumbering(target, [target], []))
    expect(mentions[0]).toEqual({ url: U1, kind: 'image', index: 1 })
    expect(mentions[0]?.label).toBeUndefined()
    expect(usesArchetypeMentionLabels(target)).toBe(false)
    expect(usesArchetypeMentionLabels(sixhomeNode({}))).toBe(true)
  })

  it('currentMentionReferences 与真相源逐位一致（chip 编号 = 面板编号）', () => {
    const target = sixhomeNode({ referenceImageUrls: [U1, U2], referenceAudioUrls: [AUDIO] })
    expect(currentMentionReferences(target, [target], []))
      .toEqual(referenceNumberingToMentions(resolveReferenceNumbering(target, [target], [])))
  })
})

describe('6home 尾帧占位边：面板顺序 = 发送顺序', () => {
  // 6home 声明 lastFrameToImageRef → 尾帧边落 image_ref[1]（占位），面板按位置序显示：
  //   面板① = 上传的第一张，② = 尾帧。发送侧此前是「边在前 + 上传在后」→ 面板① ≠ 请求@图1。
  const archetype = getArchetypeById('sixhome-video')!
  const target = sixhomeNode({ referenceImageUrls: [U1] })
  const tail = imageSource('tail-src', TAIL)
  const edges = [{ id: 'e1', source: 'tail-src', target: 'target', mode: 'last_frame', order: 0 }] as unknown as GenerationCanvasEdge[]

  it('面板顺序：上传的图是①，尾帧是②', () => {
    expect(orderedReferenceImageUrls(target, [target, tail], edges)).toEqual([U1, TAIL])
  })

  it('发送数组按面板顺序 —— 请求里的 @图1 就是面板①', () => {
    const references = resolveGenerationReferences(target, { nodes: [target, tail], edges })
    expect(references.orderedReferenceImages).toEqual([U1, TAIL])
    // 发给模型的图片数组（buildArchetypeInputParams 的 image_ref 槽）
    const input = buildArchetypeInputParams(target.meta as Record<string, unknown>, archetype, {
      firstFrameUrl: null,
      lastFrameUrl: null,
      referenceImages: references.referenceImages,
      orderedReferenceImages: references.orderedReferenceImages,
      referenceVideos: references.referenceVideos,
      referenceAudios: references.referenceAudios,
    })
    expect(input.reference_image_urls).toEqual([U1, TAIL])
    // @ 投影用的有序列表同样按面板顺序 → 面板① = @图1
    expect(orderedSentImageReferenceUrls(target.meta as Record<string, unknown>, archetype, references.orderedReferenceImages ?? []))
      .toEqual([U1, TAIL])
  })

  it('没声明 lastFrameToImageRef 的档案不产出面板顺序（其余档案行为一字不变）', () => {
    const other = {
      id: 'target', kind: 'video', title: '镜头', position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots',
      meta: { archetype: { id: 'seedance-2', modeId: 'omni' }, referenceImageUrls: [U1] },
    } as unknown as GenerationCanvasNode
    const references = resolveGenerationReferences(other, { nodes: [other], edges: [] })
    expect(references.orderedReferenceImages).toBeUndefined()
  })
})
