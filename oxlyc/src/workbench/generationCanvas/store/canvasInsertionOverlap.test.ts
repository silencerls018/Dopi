import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { setClipboard } from './canvasClipboard'
import { getNodeSize } from '../model/generationNodeKinds'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

// 只检查画面上的卡片主体。角色卡等专用样式的实际宽度可能与存档尺寸不同。
function overlaps(a: GenerationCanvasNode, b: GenerationCanvasNode): boolean {
  const sa = resolveNodeVisualSize(a)
  const sb = resolveNodeVisualSize(b)
  return (
    a.position.x < b.position.x + sb.width &&
    a.position.x + sa.width > b.position.x &&
    a.position.y < b.position.y + sb.height &&
    a.position.y + sa.height > b.position.y
  )
}

// 同分类内任意两张卡是否重叠（跨分类不同屏、不算遮挡）。
function hasOverlapWithinCategory(nodes: GenerationCanvasNode[]): boolean {
  const byCat = new Map<string, GenerationCanvasNode[]>()
  for (const n of nodes) {
    const cat = n.categoryId || 'shots'
    const list = byCat.get(cat) ?? []
    list.push(n)
    byCat.set(cat, list)
  }
  for (const list of byCat.values()) {
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        if (overlaps(list[i], list[j])) return true
      }
    }
  }
  return false
}

function resetCanvas(): void {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
}

describe('画布插入避让：所有交互式入口都不让卡片相互遮挡', () => {
  beforeEach(resetCanvas)

  it('横版角色卡在旧整理间距下不盖住邻居，新插入和重新整理也使用实际尺寸', () => {
    const store = useGenerationCanvasStore.getState()
    const draft = { kind: 'image' as const, categoryId: 'cast', size: { width: 340, height: 280 },
      meta: { modelKey: 'test', ratio: '16:9' } }
    for (const x of [160, 472]) {
      store.addNode({ ...draft, position: { x, y: 160 }, exactPosition: true })
    }
    const saved = useGenerationCanvasStore.getState().nodes
    expect(saved.map(node => node.position.x)).toEqual([160, 472])
    expect(saved.map(node => resolveNodeVisualSize(node).width)).toEqual([288, 288])
    expect(hasOverlapWithinCategory(saved)).toBe(false)
    store.addNode({ ...draft, position: { x: 400, y: 160 } })
    expect(hasOverlapWithinCategory(useGenerationCanvasStore.getState().nodes)).toBe(false)
    store.tidyCategory('cast', 1.7)
    expect(hasOverlapWithinCategory(useGenerationCanvasStore.getState().nodes)).toBe(false)
  })

  it('addNode：传入与已有卡相同的落点，被挪开不重叠', () => {
    const store = useGenerationCanvasStore.getState()
    store.addNode({ kind: 'image', position: { x: 100, y: 100 }, categoryId: 'shots' })
    store.addNode({ kind: 'image', position: { x: 100, y: 100 }, categoryId: 'shots' })
    expect(hasOverlapWithinCategory(useGenerationCanvasStore.getState().nodes)).toBe(false)
  })

  it('addNode exactPosition：成组紧凑布局信任原值、不被避让推散', () => {
    const store = useGenerationCanvasStore.getState()
    store.addNode({ kind: 'image', position: { x: 100, y: 100 }, categoryId: 'shots' })
    // 切图瓦片式：落点与已有卡重叠，但 exactPosition 要求原地放置（不挪）。
    const tile = store.addNode({ kind: 'image', position: { x: 120, y: 110 }, categoryId: 'shots', exactPosition: true })
    expect(tile.position).toEqual({ x: 120, y: 110 })
    expect(hasOverlapWithinCategory(useGenerationCanvasStore.getState().nodes)).toBe(true)
  })

  it('addNode：连续多次不传落点，互不重叠', () => {
    const store = useGenerationCanvasStore.getState()
    for (let i = 0; i < 6; i += 1) store.addNode({ kind: 'image', categoryId: 'shots' })
    expect(hasOverlapWithinCategory(useGenerationCanvasStore.getState().nodes)).toBe(false)
  })

  it('定妆式右侧贴卡：右槽被占也不重叠（addNode 总闸覆盖）', () => {
    const store = useGenerationCanvasStore.getState()
    const src = store.addNode({ kind: 'image', position: { x: 0, y: 0 }, categoryId: 'cast' })
    // 模拟 buildFixationNode 的「源右侧 + 64」落点，且该处已被占
    const rightSlot = { x: src.position.x + getNodeSize(src).width + 64, y: src.position.y }
    const occupied = store.addNode({ kind: 'image', position: rightSlot, categoryId: 'cast' })
    expect(occupied.position).toEqual(rightSlot)
    store.addNode({ kind: 'image', position: rightSlot, categoryId: 'cast' })
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(nodes).toHaveLength(3)
    expect(hasOverlapWithinCategory(nodes)).toBe(false)
  })

  it('duplicateNodeForRegeneration：变体不压住原卡', () => {
    const store = useGenerationCanvasStore.getState()
    const src = store.addNode({ kind: 'image', position: { x: 50, y: 50 }, categoryId: 'shots' })
    store.duplicateNodeForRegeneration(src.id)
    expect(hasOverlapWithinCategory(useGenerationCanvasStore.getState().nodes)).toBe(false)
  })

  it('copyNodeToCategory：跨分类副本在目标分类内不重叠', () => {
    const store = useGenerationCanvasStore.getState()
    const src = store.addNode({ kind: 'image', position: { x: 50, y: 50 }, categoryId: 'shots' })
    // 目标分类已有一张卡正好坐在副本默认落点上
    store.addNode({ kind: 'image', position: { x: 50 + 36, y: 50 + 36 }, categoryId: 'scene' })
    store.copyNodeToCategory(src.id, 'scene')
    expect(hasOverlapWithinCategory(useGenerationCanvasStore.getState().nodes)).toBe(false)
  })

  it('paste：整簇粘贴避开已有内容，且保住簇内相对排布', () => {
    const store = useGenerationCanvasStore.getState()
    // 画布已有一张卡，落在粘贴簇 +36 偏移后的落点上
    store.addNode({ kind: 'image', position: { x: 36, y: 36 }, categoryId: 'shots' })
    const a: GenerationCanvasNode = { id: 'clip-a', kind: 'image', title: 'A', prompt: '', categoryId: 'shots', position: { x: 0, y: 0 } }
    const b: GenerationCanvasNode = { id: 'clip-b', kind: 'image', title: 'B', prompt: '', categoryId: 'shots', position: { x: 0, y: 320 } }
    setClipboard({ nodes: [a, b], edges: [] })
    store.pasteNodes()
    const nodes = useGenerationCanvasStore.getState().nodes
    expect(hasOverlapWithinCategory(nodes)).toBe(false)
    // 簇内相对位移保持：两张粘贴卡的 y 差仍是 320（刚体平移，不变形）
    const pa = nodes.find((n) => n.title === 'A 副本')
    const pb = nodes.find((n) => n.title === 'B 副本')
    expect(pa && pb).toBeTruthy()
    if (pa && pb) expect(pb.position.y - pa.position.y).toBe(320)
  })
})
