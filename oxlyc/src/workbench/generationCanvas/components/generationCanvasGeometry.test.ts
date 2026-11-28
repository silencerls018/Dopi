import { describe, expect, it } from 'vitest'
import {
  canvasBackgroundGridSize,
  getNodeSize,
  getSelectedBounds,
  getCanvasGroupBoxes,
  getCollapsedGroupNodeIds,
} from './generationCanvasGeometry'
import { getGenerationNodeDefaultSize } from '../model/generationNodeKinds'
import { INLINE_COMPOSER_DEFAULT_HEIGHT, INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT } from '../nodes/inlineComposerLayout'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'

function makeNode(partial: Partial<GenerationCanvasNode> & Pick<GenerationCanvasNode, 'id' | 'kind'>): GenerationCanvasNode {
  return {
    title: partial.title ?? '',
    position: partial.position ?? { x: 0, y: 0 },
    ...partial,
  } as GenerationCanvasNode
}

describe('getNodeSize — 单一尺寸真相源', () => {
  it('保留显式媒体尺寸，并计入常驻编辑区', () => {
    const node = makeNode({ id: 'a', kind: 'image', size: { width: 555, height: 333 } })
    expect(getNodeSize(node)).toEqual({ width: 555, height: 333 + INLINE_COMPOSER_DEFAULT_HEIGHT })
  })

  it('无 size 时使用默认媒体尺寸和常驻编辑区，角色卡保留实际宽度', () => {
    const character = makeNode({ id: 'c', kind: 'character' })
    expect(getNodeSize(character)).toEqual({ width: 200, height: 190 + INLINE_COMPOSER_DEFAULT_HEIGHT })
    expect(getNodeSize(character)).not.toEqual({ width: 320, height: 360 })
    expect(getNodeSize(character)).not.toEqual({ width: 300, height: 220 })

    // video 在 registry 里是 420×340；旧的 300×220 命中框比真实窄一大截 → 框选选不中。
    const video = makeNode({ id: 'v', kind: 'video' })
    expect(getNodeSize(video)).toEqual({ width: 420, height: 340 + INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT })
    expect(getNodeSize(video).width).toBe(420)
    expect(getNodeSize(video).height).toBe(340 + INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT)
  })

  it('所有图片生成类型都计入常驻编辑区，专用节点保留原尺寸', () => {
    for (const kind of ['text', 'character', 'scene', 'image', 'keyframe', 'video', 'shot', 'output', 'panorama', 'scene3d', 'asset'] as const) {
      const node = makeNode({ id: `n-${kind}`, kind })
      const size = getGenerationNodeDefaultSize(kind)
      const width = kind === 'character' ? 200 : kind === 'scene' ? 320 : size.width
      const editorHeight = kind === 'video' ? INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT : ['image', 'character', 'scene', 'keyframe'].includes(kind) ? INLINE_COMPOSER_DEFAULT_HEIGHT : 0
      expect(getNodeSize(node)).toEqual({ width, height: size.height + editorHeight })
    }
  })
})

describe('几何调用点使用真实渲染尺寸', () => {
  it('getSelectedBounds 用 per-kind 真实尺寸算包围盒（video 比 300×220 大）', () => {
    const size = getGenerationNodeDefaultSize('video')
    const node = makeNode({ id: 'v', kind: 'video', position: { x: 100, y: 0 }, size })
    const bounds = getSelectedBounds([node], ['v'])
    // 右/下边界 = position + registry size。旧实现内联 300×220 会算小。
    expect(bounds?.width).toBe(size.width)
    expect(bounds?.height).toBe(size.height + INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT)
  })

  it('getSelectedBounds 用真实渲染尺寸算卡片包围盒（character-card 实际宽 200）', () => {
    const node = makeNode({ id: 'c', kind: 'character', position: { x: 40, y: 50 }, size: getGenerationNodeDefaultSize('character') })
    const bounds = getSelectedBounds([node], ['c'])
    expect(bounds).toMatchObject({ minX: 40, minY: 50, width: 200, height: 190 + INLINE_COMPOSER_DEFAULT_HEIGHT })
  })

  it('getCanvasGroupBoxes 用真实渲染尺寸算成员包围盒', () => {
    const visualSize = { width: 520, height: 410 }
    const nodes = [
      makeNode({ id: 'v1', kind: 'video', position: { x: 0, y: 0 }, categoryId: 'shots', size: visualSize }),
      makeNode({ id: 'v2', kind: 'video', position: { x: 560, y: 0 }, categoryId: 'shots', size: visualSize }),
    ]
    const group: NodeGroup = {
      id: 'g1',
      name: 'G',
      categoryId: 'shots',
      nodeIds: ['v1', 'v2'],
      createdAt: 0,
      updatedAt: 0,
    }
    const [box] = getCanvasGroupBoxes([group], nodes)
    expect(box.width).toBe(visualSize.width * 2 + 40 + 48)
    expect(box.height).toBe(visualSize.height + INLINE_VIDEO_COMPOSER_DEFAULT_HEIGHT + 48 + 40)
  })

  it('折叠组收成左上标题条，并投影全部后代成员 id', () => {
    const nodes = [
      makeNode({ id: 'a', kind: 'image', position: { x: 100, y: 80 }, categoryId: 'shots' }),
      makeNode({ id: 'b', kind: 'image', position: { x: 420, y: 80 }, categoryId: 'shots' }),
    ]
    const groups: NodeGroup[] = [
      { id: 'parent', name: '场 1', categoryId: 'shots', nodeIds: [], collapsed: true, createdAt: 0, updatedAt: 0 },
      { id: 'child-a', name: '人物 A', categoryId: 'shots', nodeIds: ['a'], parentGroupId: 'parent', createdAt: 0, updatedAt: 0 },
      { id: 'child-b', name: '人物 B', categoryId: 'shots', nodeIds: ['b'], parentGroupId: 'parent', createdAt: 0, updatedAt: 0 },
    ]
    const [box] = getCanvasGroupBoxes(groups, nodes)
    expect(box).toMatchObject({ width: 220, height: 48 })
    expect(box.left).toBe(76)
    expect(getCollapsedGroupNodeIds(groups)).toEqual(new Set(['a', 'b']))
  })

  it('父组包围全部子组成员，并在子组之前渲染', () => {
    const nodes = [makeNode({ id: 'a', kind: 'image', categoryId: 'shots', position: { x: 0, y: 0 } })]
    const groups: NodeGroup[] = [
      { id: 'child', name: '人物｜张三', categoryId: 'shots', nodeIds: ['a'], parentGroupId: 'parent', createdAt: 0, updatedAt: 0 },
      { id: 'parent', name: '场 1-1｜凌晨便利店', categoryId: 'shots', nodeIds: [], createdAt: 0, updatedAt: 0 },
    ]
    const boxes = getCanvasGroupBoxes(groups, nodes)
    expect(boxes.map((box) => box.group.id)).toEqual([])
  })

  it('单节点子组不显示，但包含多个后代节点的场次父组正常显示', () => {
    const nodes = [
      makeNode({ id: 'a', kind: 'image', categoryId: 'shots', position: { x: 0, y: 0 } }),
      makeNode({ id: 'b', kind: 'image', categoryId: 'shots', position: { x: 320, y: 0 } }),
      makeNode({ id: 'c', kind: 'image', categoryId: 'shots', position: { x: 640, y: 0 } }),
    ]
    const groups: NodeGroup[] = [
      { id: 'parent', name: '场 1', categoryId: 'shots', nodeIds: [], createdAt: 0, updatedAt: 0 },
      ...nodes.map((node) => ({ id: `child-${node.id}`, name: node.title, categoryId: 'shots' as const, nodeIds: [node.id], parentGroupId: 'parent', createdAt: 0, updatedAt: 0 })),
    ]
    const boxes = getCanvasGroupBoxes(groups, nodes)
    expect(boxes.map((box) => box.group.id)).toEqual(['parent'])
    expect(boxes[0]).toMatchObject({ memberCount: 3, depth: 0, hasChildren: true })
  })
})

describe('canvasBackgroundGridSize', () => {
  it('keeps on-screen dot spacing in the comfort band while zooming out', () => {
    expect(canvasBackgroundGridSize(1)).toBe(24)
    expect(canvasBackgroundGridSize(0.75)).toBe(18)
    expect(canvasBackgroundGridSize(0.5)).toBe(24)
    expect(canvasBackgroundGridSize(0.2)).toBeCloseTo(19.2, 5)
    expect(canvasBackgroundGridSize(0)).toBe(24)
    expect(canvasBackgroundGridSize(Number.NaN)).toBe(24)
  })
})
