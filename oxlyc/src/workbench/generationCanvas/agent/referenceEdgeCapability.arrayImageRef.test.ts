// 回归：数组型 image_ref 视频模型的**第 2 张图**连线被误判为「目标模型不支持这种参考连线」。
//
// 根因（2026-10-31 用户实测：6home 只能连 1 张图，连第 2 张就弹「目标模型不支持这种参考连线」）：
//   ① selectConnectionEdgeMode：图片源 → 视频目标，若当前模式**没有 characterIndexed 的 image_ref 数组槽**，
//      就按「单帧 i2v」老口径发边语义：第 1 张 → first_frame，第 2 张 → last_frame，第 3 张起 → reference。
//   ② validateReferenceEdge 用 EDGE_MODE_SLOTS 判「目标吃不吃」：first_frame 认 ['first_frame','image_ref']，
//      但 **last_frame 只认 ['last_frame']** —— 只声明 image_ref 数组槽的模型（6home / Kling / Sora 这类）
//      于是第 2 张图被判 unsupported_reference。
//   ③ 但**落槽器** assignEdgeToSlot 早就把 last_frame 兜到 image_ref[1]（注释写明「Kling/Sora 尾帧 = image_ref[1]」）。
//
// 于是校验器比落槽器更严 → 明明能落的槽被拒。修法：把 last_frame 的可落槽集合与落槽器对齐（加 image_ref），
// 与 first_frame 对称。**不改** ①（first/last 语义仍是有序数组位 0/1，表达「第 1 张/第 2 张参考图」），
// 也**不改** @ 投影（那由槽的 characterIndexed 决定，6home 故意不设）。
import { describe, expect, it } from 'vitest'
import {
  archetypeForNode,
  selectConnectionEdgeMode,
  validateReferenceEdge,
} from './referenceEdgeCapability'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

const node = (id: string, kind: GenerationCanvasNode['kind'], extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode =>
  ({
    id,
    kind,
    title: id,
    position: { x: 0, y: 0 },
    ...extra,
  }) as GenerationCanvasNode

/** 6home 视频节点：meta.archetype.id 显式认领档案（catalog 行带 meta.archetypeId='sixhome-video'）。 */
const sixhomeTarget = (): GenerationCanvasNode =>
  node('v6', 'video', {
    meta: { modelKey: 'sixhome', modelVendor: 'sixhome', archetype: { id: 'sixhome-video', modeId: 'reference' } },
  })

const imageSource = (id: string): GenerationCanvasNode =>
  node(id, 'image', { result: { type: 'image', url: `oxlyc-local://${id}.png` } as GenerationCanvasNode['result'] })

const audioSource = (id: string): GenerationCanvasNode =>
  node(id, 'asset', { result: { type: 'audio', url: `oxlyc-local://${id}.mp3` } as GenerationCanvasNode['result'] })

const edge = (source: string, target: string, mode: GenerationCanvasEdge['mode']): GenerationCanvasEdge =>
  ({ id: `${source}->${target}`, source, target, mode }) as GenerationCanvasEdge

describe('数组型 image_ref 视频模型：第 2 张参考图连线不得被误拒', () => {
  it('夹具自检：6home 档案只声明 image_ref + audio_ref，没有 first_frame / last_frame 槽', () => {
    const archetype = archetypeForNode(sixhomeTarget())
    expect(archetype?.id).toBe('sixhome-video')
    const kinds = new Set(archetype!.modes.flatMap((m) => m.slots.map((s) => s.kind)))
    expect(kinds.has('image_ref')).toBe(true)
    expect(kinds.has('audio_ref')).toBe(true)
    expect(kinds.has('first_frame')).toBe(false)
    expect(kinds.has('last_frame')).toBe(false)
  })

  it('第 2 张图：边语义是 last_frame，但目标有 image_ref 数组槽 → 放行', () => {
    const target = sixhomeTarget()
    const source = imageSource('img2')
    const mode = selectConnectionEdgeMode(source, target, [edge('img1', 'v6', 'first_frame')])
    expect(mode).toBe('last_frame')
    expect(validateReferenceEdge(source, target, mode)).toEqual({ ok: true })
  })

  it('第 1 张图（first_frame）与第 3 张起（reference）都放行', () => {
    const target = sixhomeTarget()
    expect(validateReferenceEdge(imageSource('img1'), target, 'first_frame')).toEqual({ ok: true })
    expect(validateReferenceEdge(imageSource('img3'), target, 'reference')).toEqual({ ok: true })
  })

  it('音频参考（audio_ref）放行', () => {
    const target = sixhomeTarget()
    const mode = selectConnectionEdgeMode(audioSource('a1'), target, [])
    expect(mode).toBe('reference')
    expect(validateReferenceEdge(audioSource('a1'), target, mode)).toEqual({ ok: true })
  })

  it('真落到槽里：第 1 张 → image_ref[0]、第 2 张 → image_ref[1]、音频 → audio_ref[0]', () => {
    const target = sixhomeTarget()
    const nodes = [target, imageSource('img1'), imageSource('img2'), audioSource('a1')]
    const edges = [edge('img1', 'v6', 'first_frame'), edge('img2', 'v6', 'last_frame'), edge('a1', 'v6', 'reference')]
    const slots = resolveReferenceSlots(target, nodes, edges)
    const image = slots.find((s) => s.slotKind === 'image_ref')!
    const audio = slots.find((s) => s.slotKind === 'audio_ref')!
    expect(image.fills.map((f) => f.position)).toEqual([0, 1])
    expect(image.fills.map((f) => f.url)).toEqual(['oxlyc-local://img1.png', 'oxlyc-local://img2.png'])
    expect(audio.fills.map((f) => f.position)).toEqual([0])
  })

  it('对照：仍要拒「模型根本不吃的参考」（纯文生模型没有 image_ref 槽）', () => {
    const t2i = node('k1', 'image', { meta: { modelKey: 'imagen-4', modelVendor: 'x', archetype: { id: 'imagen-4', modeId: 't2i' } } })
    const verdict = validateReferenceEdge(imageSource('img1'), t2i, 'first_frame')
    expect(verdict.ok).toBe(false)
  })
})
