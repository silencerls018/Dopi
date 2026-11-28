import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { InsertionViewport } from './insertionViewport'
import { visibleInsertionPosition } from './visibleInsertionPosition'

/**
 * 使用真实节点足迹避让。有当前视野时只在视野内寻找位置，空间不足时允许重叠；
 * 没有挂载画布时保留原来的邻近空位搜索。批量入口求统一位移，不改变内部布局。
 */

const GAP = 48

export type NodeBox = Pick<GenerationCanvasNode, 'meta' | 'prompt' | 'categoryId' | 'renderKind'> & {
  kind: GenerationNodeKind
  position: { x: number; y: number }
  size?: { width: number; height: number }
}

type Size = { width: number; height: number }
type Point = { x: number; y: number }
type InsertionOptions = { viewport?: InsertionViewport; node?: Omit<NodeBox, 'position'> }

// 节点足迹 = 名义尺寸 + NODE_RENDER_SAFETY（吸收渲染比名义大的增量）。与批量布局
// (agent/trajectoryLayout) 共用 model 层的同一足迹函数——单插避让和批量布局同一余量，
// 不许各搞一套（第二真相源）。
function sizeFor(node: Omit<NodeBox, 'position'>): Size {
  return getGenerationNodeFootprintSize(node.kind, node.size, node)
}

/** 两个轴对齐矩形是否相交。 */
function overlaps(aPos: Point, aSize: Size, bPos: Point, bSize: Size): boolean {
  return (
    aPos.x < bPos.x + bSize.width &&
    aPos.x + aSize.width > bPos.x &&
    aPos.y < bPos.y + bSize.height &&
    aPos.y + aSize.height > bPos.y
  )
}

function collidesAny(pos: Point, size: Size, existing: readonly NodeBox[]): boolean {
  return existing.some((node) => overlaps(pos, size, node.position, sizeFor(node)))
}

// 8 个方向（先右/下，再四角/左/上），保证优先往右下铺、视觉自然。两个螺旋解算器共用。
const SPIRAL_DIRS: readonly Point[] = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: 1, y: -1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
  { x: -1, y: -1 },
]

/**
 * 当前视野内优先寻找靠近 base 的空位；没有视野时按螺旋搜索。
 * 螺旋环 r=0..maxRings，每环 8 个方向，步距 = 新节点尺寸 + GAP（保证一步就能跨过一张卡）。
 * 全部命中（极端密集）→ 返回最后一个候选（不再无限找，行为可预期）。
 *
 * `existing` 只应传**同分类**（同屏可见）节点：画布按 activeCategoryId 分屏渲染
 * （GenerationCanvas 只画 categoryId===activeCategoryId 的节点），跨分类节点不同屏、不遮挡，
 * 拿它们避让只会把新节点无谓推远。
 */
export function resolveInsertionPosition(
  newKind: GenerationNodeKind,
  base: Point,
  existing: readonly NodeBox[],
  options: number | InsertionOptions = 6,
): Point {
  const size = sizeFor(typeof options === 'number' ? { kind: newKind } : options.node ?? { kind: newKind })
  const maxRings = typeof options === 'number' ? options : 6
  if (typeof options !== 'number' && options.viewport) {
    return visibleInsertionPosition(base, size, existing.map(node => ({ ...node.position, ...sizeFor(node) })), options.viewport)
  }
  if (!collidesAny(base, size, existing)) return base

  const stepX = Math.round(size.width + GAP)
  const stepY = Math.round(size.height + GAP)
  let last = base
  for (let ring = 1; ring <= maxRings; ring += 1) {
    for (const dir of SPIRAL_DIRS) {
      const candidate = {
        x: Math.round(base.x + dir.x * stepX * ring),
        y: Math.round(base.y + dir.y * stepY * ring),
      }
      last = candidate
      if (!collidesAny(candidate, size, existing)) return candidate
    }
  }
  return last
}

/**
 * 批量插入只求统一位移，保留组内相对排布。有视野时优先保证可见；
 * 无视野时沿用按整簇尺寸递增的空位搜索。
 */
export function resolveGroupInsertionDelta(
  boxes: readonly NodeBox[],
  existing: readonly NodeBox[],
  options: number | Pick<InsertionOptions, 'viewport'> = 6,
): Point {
  if (!boxes.length) return { x: 0, y: 0 }
  const maxRings = typeof options === 'number' ? options : 6
  const groupCollides = (dx: number, dy: number): boolean =>
    boxes.some((box) => collidesAny({ x: box.position.x + dx, y: box.position.y + dy }, sizeFor(box), existing))

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const box of boxes) {
    const size = sizeFor(box)
    minX = Math.min(minX, box.position.x)
    minY = Math.min(minY, box.position.y)
    maxX = Math.max(maxX, box.position.x + size.width)
    maxY = Math.max(maxY, box.position.y + size.height)
  }
  if (typeof options !== 'number' && options.viewport) {
    // A sparse selection may have no card at its bounding-box origin. For oversized
    // batches, anchor an actual member so at least one new card remains reachable.
    if (maxX - minX > options.viewport.width || maxY - minY > options.viewport.height) {
      const first = boxes[0]
      const position = visibleInsertionPosition(first.position, sizeFor(first),
        existing.map(node => ({ ...node.position, ...sizeFor(node) })), options.viewport)
      return { x: position.x - first.position.x, y: position.y - first.position.y }
    }
    const position = visibleInsertionPosition({ x: minX, y: minY }, { width: maxX - minX, height: maxY - minY },
      existing.map(node => ({ ...node.position, ...sizeFor(node) })), options.viewport)
    return { x: position.x - minX, y: position.y - minY }
  }
  if (!groupCollides(0, 0)) return { x: 0, y: 0 }
  const stepX = Math.round(maxX - minX + GAP)
  const stepY = Math.round(maxY - minY + GAP)
  let last: Point = { x: 0, y: 0 }
  for (let ring = 1; ring <= maxRings; ring += 1) {
    for (const dir of SPIRAL_DIRS) {
      const delta = { x: dir.x * stepX * ring, y: dir.y * stepY * ring }
      last = delta
      if (!groupCollides(delta.x, delta.y)) return delta
    }
  }
  return last
}
