import { randomUUID } from 'node:crypto'
import { setNodePrompt, type CanvasSnapshot, type CanvasNode } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { rejectShotOriginParams } from '../shared/shotBlockingOrigin'
import { organizeByCategory } from './organizeCanvasLayout'
import { getCanvasLayoutProtection, planCanvasInsertion } from '../shared/canvasWorkflowLayout'
import { CANVAS_COLUMN_GAP, NODE_RENDER_SAFETY, packCanvasGrid, storedFootprint } from '../shared/canvasInsertionGeometry'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'

type Row = Record<string, unknown>
function row(value: unknown): Row {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('操作参数必须是对象')
  return value as Row
}
function ids(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length || value.some(id => typeof id !== 'string')) throw new Error('请提供节点 ID 列表')
  return [...new Set(value)] as string[]
}
function number(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e7) throw new Error('坐标或尺寸无效')
  return value
}
function nodesFor(snapshot: CanvasSnapshot, value: unknown, writable = true): CanvasNode[] {
  return ids(value).map(id => {
    const node = snapshot.nodes.find(node => node.id === id)
    if (!node) throw new Error(`节点不存在: ${id}`)
    if (writable && node.locked) throw new Error(`节点已锁定，请先在画布解锁: ${node.title || id}`)
    return node
  })
}

function layoutSelection(snapshot: CanvasSnapshot, members: CanvasNode[], op: Row) {
  // Keep legacy x/y and the published position field equally strict.
  const position = op.position === undefined ? undefined : row(op.position)
  const px = position ? number(position.x) : undefined, py = position ? number(position.y) : undefined
  const ox = op.x === undefined ? px : number(op.x), oy = op.y === undefined ? py : number(op.y)
  if ((px !== undefined && ox !== px) || (py !== undefined && oy !== py)) throw new Error('layout 的 position 与 x/y 坐标冲突，请只提供一个一致的起点')
  const explicit = ox !== undefined || oy !== undefined
  const anchor = {
    x: ox ?? Math.min(...members.map(node => node.position.x)),
    y: oy ?? Math.min(...members.map(node => node.position.y)),
  }
  if (op.columns === undefined && op.gap === undefined) {
    // An explicit origin is a placement request. Otherwise keep each category
    // near the original selection and avoid all cards outside the selection.
    return planCanvasInsertion(explicit ? { ...snapshot, nodes: members } : snapshot, new Set(members.map(n => n.id)), {
      anchor: explicit ? anchor : undefined, anchorToNodes: true,
    })
  }

  // Explicit grid coordinates follow request order, including a requested gap of zero.
  const gap = op.gap === undefined ? undefined : number(op.gap)
  const columns = op.columns === undefined ? members.length : number(op.columns)
  if (!Number.isInteger(columns) || columns < 1 || (gap !== undefined && gap < 0)) throw new Error('列数或间距无效')
  const { positions } = packCanvasGrid(members, Infinity, columns, node => {
    const size = snapshot.capabilityLayout?.sizes[node.id] ?? (gap !== undefined ? node.size : undefined)
    const box = size ?? storedFootprint(node)
    const reserve = size ? 0 : NODE_RENDER_SAFETY
    return { width: box.width - reserve + (gap ?? CANVAS_COLUMN_GAP), height: box.height - reserve + (gap ?? NODE_RENDER_SAFETY) }
  })
  for (const point of positions.values()) {
    point.x += anchor.x
    point.y += anchor.y
  }
  return positions
}

/** Validate and apply an entire edit batch to a clone, then commit once via the existing undo/save bridge. */
export function editCanvas(snapshot: CanvasSnapshot, operations: unknown): { snapshot: CanvasSnapshot; results: Row[] } {
  if (!Array.isArray(operations) || !operations.length || operations.length > 100) throw new Error('操作数必须为 1–100')
  let next = structuredClone(snapshot)
  const results: Row[] = []
  let changed = false
  let protectedBefore: ReadonlySet<string> | undefined
  let protectedNow: ReadonlySet<string> | undefined
  let membershipChanged = false
  for (const value of operations) {
    const op = row(value)
    if (op.type === 'group' || op.type === 'ungroup') {
      membershipChanged = true
      protectedNow = undefined
    }
    if (op.type === 'organize_by_category') {
      if (operations.length !== 1 || Object.keys(op).some(key => key !== 'type' && key !== 'mode'))
        throw new Error('整张画布整理须单独提交，局部排版请使用 layout。')
      const summary = organizeByCategory(next, op.mode)
      if (summary.movedCount) changed = true
      results.push(summary)
      continue
    }
    if (op.type !== 'layout') changed = true
    if (op.type === 'update') {
      let node = nodesFor(next, [op.nodeId])[0]
      if (op.prompt !== undefined) {
        if (typeof op.prompt !== 'string') throw new Error('提示词必须是文本')
        // setNodePrompt returns a document clone without transient renderer measurements.
        const layout = next.capabilityLayout
        next = setNodePrompt(next, node.id, op.prompt).snapshot
        if (layout) next.capabilityLayout = layout
        node = next.nodes.find(item => item.id === node.id)!
      }
      if (op.title !== undefined) {
        if (typeof op.title !== 'string' || !op.title.trim()) throw new Error('节点名称不能为空')
        node.title = op.title
      }
      if (op.position !== undefined) { const p = row(op.position); node.position = { x: number(p.x), y: number(p.y) } }
      if (op.size !== undefined) {
        const s = row(op.size), width = number(s.width), height = number(s.height)
        if (width < 80 || height < 40 || width > 10000 || height > 10000) throw new Error('节点尺寸超出范围')
        node.size = { width, height }
        if (next.capabilityLayout) next.capabilityLayout.sizes[node.id] = node.size
      }
      if (op.references !== undefined) {
        if (!Array.isArray(op.references) || op.references.some(value => typeof value !== 'string')) throw new Error('引用必须是 URL 列表')
        node.references = [...op.references] as string[]
      }
      if (op.modelKey !== undefined) { if (typeof op.modelKey !== 'string') throw new Error('模型标识无效'); node.meta = { ...node.meta, modelKey: op.modelKey } }
      if (op.params !== undefined) {
        rejectShotOriginParams(op.params)
        const params = row(op.params)
        if ((node.meta?.shotBlockingFirstInScene || node.meta?.shotBlockingNewSpace) &&
          ['sceneDraftKey','blockingForVideoNodeId'].some(key => key in params && params[key] !== node.meta?.[key]))
          throw new Error('首图记录属于原镜头。请为目标镜头放置逐镜草稿。')
        node.meta = { ...node.meta, ...params }
      }
      results.push({ nodeId: node.id })
    } else if (op.type === 'duplicate') {
      const sources = nodesFor(next, op.nodeIds, false), mapping = new Map<string, string>()
      const offset = op.offset === undefined ? undefined : row(op.offset)
      const dx = offset ? number(offset.x) : 0, dy = offset ? number(offset.y) : 0
      const copies: CanvasNode[] = []
      for (const node of sources) {
        const id = `node-${randomUUID()}`; mapping.set(node.id, id)
        const copy = structuredClone(node)
        if (copy.meta) {
          delete copy.meta.shotBlockingFirstInScene
          delete copy.meta.shotBlockingNewSpace
        }
        const measured = next.capabilityLayout?.sizes[node.id]
        if (next.capabilityLayout && measured) next.capabilityLayout.sizes[id] = measured
        copies.push({ ...copy, id, groupId: undefined, locked: false,
          status: node.status === 'running' || node.status === 'queued' ? 'idle' : node.status,
          position: { x: node.position.x + dx, y: node.position.y + dy } })
      }
      next.nodes.push(...copies)
      next.edges.push(...next.edges.filter(edge => mapping.has(edge.source) && mapping.has(edge.target)).map(edge => ({ ...edge, id: `edge-${randomUUID()}`, source: mapping.get(edge.source)!, target: mapping.get(edge.target)! })))
      if (!offset) {
        const positions = planCanvasInsertion(next, new Set(mapping.values()), { preserveRelative: true })
        for (const copy of copies) copy.position = positions.get(copy.id)!
      }
      results.push({ copies: Object.fromEntries(mapping) })
    } else if (op.type === 'disconnect') {
      const edgeIds = ids(op.edgeIds)
      for (const id of edgeIds) {
        const edge = next.edges.find(edge => edge.id === id)
        if (!edge) throw new Error(`连线不存在: ${id}`)
        nodesFor(next, [edge.target])
      }
      next.edges = next.edges.filter(edge => !edgeIds.includes(edge.id))
      results.push({ deletedEdgeIds: edgeIds })
    } else if (op.type === 'group') {
      const members = nodesFor(next, op.nodeIds)
      const existing = op.groupId ? next.groups?.find(group => group.id === op.groupId) : undefined
      if (op.groupId && !existing) throw new Error('分组不存在')
      if (op.name !== undefined && (typeof op.name !== 'string' || !op.name.trim())) throw new Error('分组名称不能为空')
      const categoryId = members[0].categoryId || 'shots'
      if (members.some(node => (node.categoryId || 'shots') !== categoryId)) {
        const categories = new Map<string, string[]>()
        for (const node of members) {
          const category = node.categoryId || 'shots'
          categories.set(category, [...(categories.get(category) || []), node.id])
        }
        throw new Error(`请将同一分类（categoryId）的节点放入分组；按下面分类分别 group，或只 layout 不建组。当前分类节点：${JSON.stringify(Object.fromEntries(categories))}`)
      }
      const groupId = existing?.id || `group-${randomUUID()}`
      const memberIds = members.map(node => node.id)
      for (const node of next.nodes) if (node.groupId === groupId && !memberIds.includes(node.id)) { nodesFor(next, [node.id]); delete node.groupId }
      for (const node of members) node.groupId = groupId
      next.groups = (next.groups || []).map(group => ({ ...group, nodeIds: group.nodeIds.filter(id => !memberIds.includes(id)) })).filter(group => group.id !== groupId)
      next.groups.push({ ...existing, id: groupId, name: typeof op.name === 'string' ? op.name : existing?.name || '新分组', categoryId, nodeIds: memberIds, createdAt: existing?.createdAt || Date.now(), updatedAt: Date.now() })
      results.push({ groupId })
    } else if (op.type === 'rename_group') {
      const group = next.groups?.find(group => group.id === op.groupId)
      if (!group || typeof op.name !== 'string' || !op.name.trim()) throw new Error('分组或名称无效')
      group.name = op.name; group.updatedAt = Date.now(); results.push({ groupId: group.id })
    } else if (op.type === 'ungroup') {
      const group = next.groups?.find(group => group.id === op.groupId)
      if (!group) throw new Error('分组不存在')
      for (const node of next.nodes.filter(node => node.groupId === group.id)) { nodesFor(next, [node.id]); delete node.groupId }
      next.groups = next.groups?.filter(item => item.id !== group.id).map(item => item.parentGroupId === group.id ? { ...item, parentGroupId: undefined } : item)
      results.push({ removedGroupId: group.id })
    } else if (op.type === 'layout') {
      const members = nodesFor(next, op.nodeIds, false)
      // The selection is atomic. Check both sides of any regrouping in this batch.
      protectedBefore ??= getCanvasLayoutProtection(snapshot)
      if (membershipChanged) protectedNow ??= getCanvasLayoutProtection(next)
      const blocked = members.find(node => protectedBefore?.has(node.id) || protectedNow?.has(node.id))
      if (blocked) {
        const name = blocked.title?.trim().slice(0, 48) || '未命名节点'
        const reason = blocked.locked ? '已锁定' : '暂不能移动，节点或所在分组已锁定或有未完成任务'
        throw new CanvasOperationRejected(`「${name}」${reason}。本批未执行，请只排列其余可移动节点。`, 'layout_protected')
      }
      const positions = layoutSelection(next, members, op)
      for (const node of members) {
        const point = positions.get(node.id)!
        if (point.x === node.position.x && point.y === node.position.y) continue
        node.position = point
        changed = true
      }
      results.push({ arrangedNodeIds: members.map(node => node.id) })
    } else throw new Error(`不支持的画布操作: ${String(op.type)}`)
  }
  // Renderer measurements and live task IDs must never become part of a saved graph.
  delete next.capabilityLayout
  return { snapshot: changed ? next : snapshot, results }
}

export async function editProjectCanvas(gateway: ProjectGateway, operations: unknown): Promise<{ results: Row[] }> {
  const layout = Array.isArray(operations) && operations.some(op =>
    op?.type === 'organize_by_category' || op?.type === 'layout' || (op?.type === 'duplicate' && op.offset === undefined))
  const before = layout ? await gateway.readDoc(undefined, { forLayout: true }) : await gateway.readDoc()
  const result = editCanvas(before, operations)
  if (result.snapshot !== before) await gateway.apply(result.snapshot, before)
  return { results: result.results }
}
