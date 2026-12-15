import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { planCanvasAssetReference } from './planCanvasAssetReference'

function character(id: string): GenerationCanvasNode {
  return {
    id,
    kind: 'character',
    categoryId: 'cast',
    title: id,
    prompt: '',
    position: { x: 0, y: 0 },
    result: { id: `${id}-result`, type: 'image', url: `oxlyc-local://${id}.png`, createdAt: 1 },
  }
}

function omniShot(): GenerationCanvasNode {
  return {
    id: 'shot-1',
    kind: 'video',
    categoryId: 'shots',
    title: '镜头 1',
    prompt: '',
    position: { x: 0, y: 0 },
    meta: {
      modelKey: 'bytedance/seedance-2',
      archetype: { id: 'seedance-2', modeId: 'omni' },
    },
  }
}

describe('planCanvasAssetReference', () => {
  it('counts files already selected in the shot prompt when the picker opens', () => {
    const source = character('hero')
    const target = {...omniShot(), prompt:'[素材引用]\n@[asset:https%3A%2F%2Fexample.test%2Fshot.png]'}
    expect(planCanvasAssetReference({sourceNodeId:source.id,targetNodeId:target.id,slotMetaKey:'referenceImageUrls',slotMax:1,nodes:[target,source],edges:[]}))
      .toEqual({ok:false,reason:'slot_full'})
  })
  it('角色画布图片 → 分镜视频，规划为真实有序角色参考边', () => {
    const source = character('hero')
    const target = omniShot()
    expect(
      planCanvasAssetReference({
        sourceNodeId: source.id,
        targetNodeId: target.id,
        slotMetaKey: 'referenceImageUrls',
        slotMax: 9,
        nodes: [source, target],
        edges: [],
      }),
    ).toEqual({ ok: true, mode: 'character_ref', alreadyInSlot: false })
  })

  it('同一个跨画布引用已经存在时保持幂等', () => {
    const source = character('hero')
    const target = omniShot()
    const edges: GenerationCanvasEdge[] = [
      { id: 'hero-shot', source: source.id, target: target.id, mode: 'character_ref', order: 0 },
    ]
    expect(
      planCanvasAssetReference({
        sourceNodeId: source.id,
        targetNodeId: target.id,
        slotMetaKey: 'referenceImageUrls',
        slotMax: 9,
        nodes: [source, target],
        edges,
      }),
    ).toEqual({ ok: true, mode: 'character_ref', existingEdgeId: 'hero-shot', alreadyInSlot: true })
  })

  it('参考槽已满时不创建一条显示和发送都落不进去的假边', () => {
    const target = omniShot()
    const sources = Array.from({ length: 10 }, (_, index) => character(`c${index}`))
    const edges: GenerationCanvasEdge[] = sources.slice(0, 9).map((source, index) => ({
      id: `e${index}`,
      source: source.id,
      target: target.id,
      mode: 'character_ref',
      order: index,
    }))
    expect(
      planCanvasAssetReference({
        sourceNodeId: sources[9].id,
        targetNodeId: target.id,
        slotMetaKey: 'referenceImageUrls',
        slotMax: 9,
        nodes: [...sources, target],
        edges,
      }),
    ).toEqual({ ok: false, reason: 'slot_full' })
  })
})
