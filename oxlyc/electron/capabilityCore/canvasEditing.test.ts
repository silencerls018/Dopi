import { describe, expect, it, vi } from 'vitest'
import { editCanvas, editProjectCanvas } from './canvasEditing'
import type { CanvasSnapshot } from './canvasGraph'
import { storedFootprint } from '../shared/canvasInsertionGeometry'
import { planCanvasLayout } from '../shared/canvasWorkflowLayout'
import { markdownToTiptapContent } from './markdownToTiptap'
import { organizeCanvasTool } from '../shared/organizeCanvasTool'

const fixture = (): CanvasSnapshot => ({ capabilityCanvasId: 'one', selectedNodeIds: ['a'], nodes: [
  { id: 'a', kind: 'text', title: '原名', prompt: '原文\n不能改', contentJson: { type: 'doc', content: [] }, position: { x: 10, y: 20 }, size: { width: 200, height: 100 } },
  { id: 'b', kind: 'image', title: '素材', prompt: '图片', position: { x: 100, y: 100 }, result: { url: 'asset://original' } },
], edges: [{ id: 'e', source: 'a', target: 'b', mode: 'reference' }], groups: [] })

describe('canvas assistant edits', () => {
  it('uses real renderer sizes, preserves frozen groups and commits only coordinates in one write', async () => {
    const source = fixture()
    source.nodes.reverse()
    source.nodes.push(
      { id: 'empty', title: '空草稿', kind: 'image', position: { x: 9, y: 18 }, status: 'idle' },
      { id: 'queued', title: '下一批', kind: 'image', position: { x: 9, y: 18 }, status: 'idle' },
    )
    source.groups = [{ id: 'g', name: '在做的分组', categoryId: 'shots', nodeIds: ['empty', 'queued'], createdAt: 1, updatedAt: 1 }]
    source.capabilityLayout = { sizes: { a: { width: 2200, height: 120 } }, busyNodeIds: ['queued'] }
    const original = structuredClone(source)
    const readDoc = vi.fn(async () => source), apply = vi.fn()
    const gateway = { readDoc, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    const { results } = await editProjectCanvas(gateway, organizeCanvasTool.build({}).operations)
    expect(readDoc).toHaveBeenCalledWith(undefined, { forLayout: true })
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply.mock.calls[0][1]).toBe(source)
    expect(source).toEqual(original)
    const next: CanvasSnapshot = apply.mock.calls[0][0]
    expect(next).not.toHaveProperty('capabilityLayout')
    expect(next.nodes[1].position.x + 2200).toBeLessThan(next.nodes[0].position.x)
    expect(next.nodes.slice(2)).toEqual(source.nodes.slice(2))
    expect(next.groups).toEqual(source.groups)
    expect(next.edges).toEqual(source.edges)
    expect(results[0]).toMatchObject({ mode: 'flow', busyCount: 1, fixedGroupMemberCount: 1,
      protectedCount: 2, overlapCount: 1, skippedGroupNames: ['在做的分组'] })
    expect(results[0].message).toContain('未完成任务')
    expect(results[0].message).toContain('重叠')
  })
  it('rejects invalid modes, mixed whole-canvas edits and misleading partial targets atomically', async () => {
    const source = fixture(), apply = vi.fn()
    const gateway = { readDoc: async () => source, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    const op = { type: 'organize_by_category', mode: 'flow' }
    for (const operations of [[{ ...op, mode: 'unknown' }], [{ ...op, nodeIds: ['a'] }], [op, { type: 'update', nodeId: 'a', title: '改名' }]])
      await expect(editProjectCanvas(gateway, operations)).rejects.toThrow()
    expect(apply).not.toHaveBeenCalled()
    expect(source).toEqual(fixture())
  })
  it('organizes 266 nodes into their existing category views in one undoable write and skips a repeat', async () => {
    const source = fixture()
    source.nodes = Array.from({ length: 266 }, (_, i) => ({
      ...source.nodes[i % 2], id: 'n' + i, kind: 'image', position: { x: 0, y: 0 },
      categoryId: i < 11 ? 'scene' : i < 14 ? 'prop' : i < 18 ? 'cast' : i < 104 ? 'shots' : undefined,
    }))
    source.edges = [{ id: 'link', source: 'n3', target: 'n48' }]
    source.selectedNodeIds = ['n3', 'n48']
    source.groups = [
      { id: 'g1', name: '布景', categoryId: 'scene', nodeIds: ['n0', 'n2'], createdAt: 1, updatedAt: 1 },
      { id: 'g2', name: '底图', categoryId: 'shots', nodeIds: [], createdAt: 1, updatedAt: 1 },
      { id: 'g3', name: '走廊', categoryId: 'shots', parentGroupId: 'g2', nodeIds: ['n48', 'n148'], createdAt: 1, updatedAt: 1 },
    ]
    source.nodes[0].locked = true
    source.nodes[2].position.x = 2000
    const original = structuredClone(source)
    let current = source
    const apply = vi.fn(async (snapshot: CanvasSnapshot) => { current = snapshot })
    const gateway = { readDoc: async () => current, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    const operations = [{ type: 'organize_by_category' }]
    const first = await editProjectCanvas(gateway, operations)
    expect(first.results[0].mode).toBe('type')
    expect(first.results[0]).toMatchObject({ categoryCounts: { scene: 11, prop: 3, cast: 4, shots: 248 },
      lockedCount: 1, fixedGroupMemberCount: 1 })
    expect(first.results[0].movedCount).toBeGreaterThan(250)
    expect(current.nodes[0]).toEqual(original.nodes[0])
    expect(current.nodes[2]).toEqual(original.nodes[2])
    expect({ ...current, nodes: current.nodes.map((n, i) => ({ ...n, position: original.nodes[i].position })) }).toEqual(original)
    expect(source).toEqual(original)
    const boxes = current.nodes.map(node => ({ ...node.position, ...storedFootprint(node) }))
    const overlap = boxes.some((box, i) => boxes.slice(i + 1).some(other =>
      box.x < other.x + other.width && box.x + box.width > other.x && box.y < other.y + other.height && box.y + box.height > other.y))
    expect(overlap).toBe(false)
    expect((await editProjectCanvas(gateway, operations)).results[0].movedCount).toBe(0)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(current, source)
  })
  it('renames without replacing prompt, rich text, ids or assets; moves and resizes atomically', () => {
    const before = fixture(), original = structuredClone(before)
    const { snapshot } = editCanvas(before, [{ type: 'update', nodeId: 'a', title: '新名', position: { x: 50, y: 80 }, size: { width: 300, height: 160 } }])
    expect(snapshot.nodes[0]).toEqual({ ...before.nodes[0], title: '新名', position: { x: 50, y: 80 }, size: { width: 300, height: 160 } })
    expect(snapshot.nodes[1]).toEqual(before.nodes[1]); expect(before).toEqual(original)
  })
  it('updates text-node rich text along with the requested prompt', () => {
    const before = fixture()
    before.nodes[0].contentJson = { type: 'doc', content: markdownToTiptapContent(before.nodes[0].prompt!) }
    const { snapshot } = editCanvas(before, [{ type: 'update', nodeId: 'a', prompt: '第一行\n第二行' }])
    expect(snapshot.nodes[0].prompt).toBe('第一行\n第二行')
    expect(JSON.stringify(snapshot.nodes[0].contentJson)).toContain('第二行')
  })
  it('keeps an independent instruction when writing a new document body', () => {
    const { snapshot } = editCanvas(fixture(), [{ type: 'update', nodeId: 'a', prompt: '第一行\n第二行' }])
    expect(snapshot.nodes[0].prompt).toBe('原文\n不能改')
    expect(snapshot.nodes[0].contentJson).toEqual({ type: 'doc', content: markdownToTiptapContent('第一行\n第二行') })
  })
  it('duplicates internal connections with fresh ids and preserves the originals', () => {
    const before = fixture(), { snapshot } = editCanvas(before, [{ type: 'duplicate', nodeIds: ['a', 'b'] }])
    expect(snapshot.nodes).toHaveLength(4); expect(snapshot.edges).toHaveLength(2)
    expect(snapshot.nodes.slice(0, 2)).toEqual(before.nodes)
    expect(snapshot.edges[1]).toMatchObject({ source: snapshot.nodes[2].id, target: snapshot.nodes[3].id })
    expect(snapshot.nodes[3].result).toEqual(before.nodes[1].result)
  })
  it('avoids measured originals and nearby nodes while copying the selection as a unit', async () => {
    const before = fixture()
    before.nodes[1].position = { x: 25, y: 380 }
    before.nodes[0].locked = true
    before.nodes.push({ id: 'busy', kind: 'image', title: '生成中', position: { x: 990, y: 20 } })
    before.capabilityLayout = {
      busyNodeIds: ['busy'],
      sizes: { a: { width: 900, height: 300 }, b: { width: 280, height: 210 }, busy: { width: 210, height: 120 } },
    }
    const source = structuredClone(before)
    const readDoc = vi.fn(async () => before), apply = vi.fn()
    const gateway = { readDoc, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    const { results } = await editProjectCanvas(gateway, [{ type: 'duplicate', nodeIds: ['a', 'b'] }])
    expect(readDoc).toHaveBeenCalledWith(undefined, { forLayout: true })
    expect(apply).toHaveBeenCalledTimes(1)
    const next: CanvasSnapshot = apply.mock.calls[0][0]
    expect(next).not.toHaveProperty('capabilityLayout')
    expect(next.nodes.slice(0, 3)).toEqual(before.nodes)
    const [a, b] = next.nodes.slice(3)
    expect(results[0].copies).toEqual({ a: a.id, b: b.id })
    expect(a.locked).toBe(false)
    expect(a.position.x).toBeGreaterThanOrEqual(1200)
    expect(b.position).toEqual({ x: a.position.x + 15, y: a.position.y + 360 })
    expect(before).toEqual(source)
  })
  it('honors an exact duplicate offset, including zero, without moving the originals', () => {
    for (const offset of [{ x: -200, y: 80 }, { x: 0, y: 0 }]) {
      const before = fixture()
      const { snapshot } = editCanvas(before, [{ type: 'duplicate', nodeIds: ['a', 'b'], offset }])
      expect(snapshot.nodes.slice(0, 2)).toEqual(before.nodes)
      expect(snapshot.nodes.slice(2).map(n => n.position)).toEqual(before.nodes.map(({ position }) => ({
        x: position.x + offset.x, y: position.y + offset.y,
      })))
    }
  })
  it('groups, changes membership, renames and ungroups without deleting nodes', () => {
    const grouped = editCanvas(fixture(), [{ type: 'group', nodeIds: ['a', 'b'], name: '场景' }])
    let snapshot = grouped.snapshot
    const results = grouped.results
    const groupId = results[0].groupId
    snapshot = editCanvas(snapshot, [{ type: 'group', groupId, nodeIds: ['b'] }, { type: 'rename_group', groupId, name: '素材组' }]).snapshot
    expect(snapshot.nodes[0].groupId).toBeUndefined(); expect(snapshot.groups?.[0]).toMatchObject({ name: '素材组', nodeIds: ['b'] })
    snapshot = editCanvas(snapshot, [{ type: 'ungroup', groupId }]).snapshot
    expect(snapshot.nodes).toHaveLength(2); expect(snapshot.groups).toEqual([]); expect(snapshot.nodes.every(node => !node.groupId)).toBe(true)
  })
  it('lays out real node sizes with gaps and disconnects selected edges', () => {
    const { snapshot } = editCanvas(fixture(), [{ type: 'layout', nodeIds: ['a', 'b'], columns: 2, gap: 40 }, { type: 'disconnect', edgeIds: ['e'] }])
    expect(snapshot.nodes[1].position).toEqual({ x: 250, y: 20 }); expect(snapshot.edges).toEqual([])
  })
  it('uses the same flow and wraps as Tidy for automatic layout, anchored beside untouched cards', () => {
    const before = fixture()
    const selected = Array.from({ length: 12 }, (_, i) => ({
      ...before.nodes[1], id: 'image-' + i, position: { x: -120, y: i * 5 },
    }))
    before.nodes = [...selected, { ...before.nodes[0], locked: true, position: { x: -120, y: 0 } }]
    before.edges = [{ id: '2-to-1', source: 'image-2', target: 'image-1' }]
    const ids = selected.map(n => n.id)
    const { snapshot, results } = editCanvas(before, [{ type: 'layout', nodeIds: ids }])
    expect(snapshot.nodes.at(-1)).toEqual(before.nodes.at(-1))
    expect(results).toEqual([{ arrangedNodeIds: ids }])
    const { positions } = planCanvasLayout({ ...before, nodes: selected })
    const first = positions.get(ids[0])!
    const origin = snapshot.nodes[0].position
    for (const node of snapshot.nodes.slice(0, selected.length)) {
      const point = positions.get(node.id)!
      expect(node.position).toEqual({ x: origin.x + point.x - first.x, y: origin.y + point.y - first.y })
    }
    expect(new Set([...positions.values()].map(p => p.y)).size).toBeGreaterThan(1)
    expect(planCanvasLayout(snapshot).summary.beforeOverlapCount).toBe(0)
    expect(snapshot.nodes[2].position.x).toBeLessThan(snapshot.nodes[1].position.x)
  })
  it('keeps each category and group at its original anchor and skips a second undo entry', async () => {
    const source = fixture()
    source.nodes.push({ id: 'voice', kind: 'audio', categoryId: 'audio', title: '声音', position: { x: -4000, y: -800 } })
    source.groups = [{ id: 'grp', categoryId: 'shots', nodeIds: ['a', 'b'], name: '分组', createdAt: 1, updatedAt: 1 }]
    let current = source
    const apply = vi.fn(async (s: CanvasSnapshot) => { current = s })
    const gateway = { readDoc: async () => current, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    const operations = [{ type: 'layout', nodeIds: ['a', 'b', 'voice'] }]
    await editProjectCanvas(gateway, operations)
    expect(current.nodes[2]).toEqual(source.nodes[2])
    expect(current.groups).toEqual(source.groups)
    expect(Math.min(current.nodes[0].position.x, current.nodes[1].position.x)).toBe(10)
    expect(Math.min(current.nodes[0].position.y, current.nodes[1].position.y)).toBe(20)
    await editProjectCanvas(gateway, operations)
    expect(apply).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledWith(current, source)
  })
  it('keeps explicit columns and gaps using the renderer measurements and any in-batch resize', () => {
    const before = fixture()
    before.capabilityLayout = { sizes: { a: { width: 810, height: 400 } }, busyNodeIds: [] }
    const update = { type: 'update', nodeId: 'a', prompt: '编辑' }
    const op = { type: 'layout', nodeIds: ['a', 'b'], gap: 0 }
    const horizontal = editCanvas(before, [update, op]).snapshot
    expect(horizontal.nodes[1].position).toEqual({ x: 820, y: 20 })
    expect(horizontal).not.toHaveProperty('capabilityLayout')
    const vertical = editCanvas(before, [{ ...op, columns: 1, gap: 75 }]).snapshot
    expect(vertical.nodes[1].position).toEqual({ x: 10, y: 495 })
    const resized = editCanvas(before, [{ ...update, size: { width: 400, height: 200 } }, op]).snapshot
    expect(resized.nodes[1].position).toEqual({ x: 410, y: 20 })
    expect(before.capabilityLayout.sizes.a.width).toBe(810)
  })
  it('keeps pending work and whole groups fixed for custom grids while preserving single-node editing', async () => {
    const source = fixture()
    source.groups = [{ id: 'grp', name: '第一场', categoryId: 'shots', nodeIds: ['a', 'b'], createdAt: 1, updatedAt: 1 }]
    source.capabilityLayout = { sizes: {}, busyNodeIds: ['b'] }
    const readDoc = vi.fn(async () => source), apply = vi.fn()
    const gateway = { readDoc, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    const op = { type: 'layout', nodeIds: ['a'], position: { x: 540, y: 250 } }
    for (const operations of [[op], [{ type: 'ungroup', groupId: 'grp' }, op]]) {
      await expect(editProjectCanvas(gateway, operations)).rejects.toMatchObject({ reason: 'layout_protected', message: expect.stringContaining('未完成任务') })
    }
    expect(readDoc).toHaveBeenCalledWith(undefined, { forLayout: true })
    expect(apply).not.toHaveBeenCalled()
    const move = { type: 'update', nodeId: 'a', position: op.position }
    expect(editCanvas(source, [move]).snapshot.nodes[0].position).toEqual(op.position)
    const running = fixture()
    running.nodes[1].status = 'running'
    expect(() => editCanvas(running, [{ type: 'group', nodeIds: ['a', 'b'] }, op])).toThrow('未完成任务')
    expect(() => editCanvas(running, [{ ...op, nodeIds: ['b'] }])).toThrow('未完成任务')
    expect(editCanvas(running, [op]).snapshot.nodes[0].position).toEqual(op.position)
  })
  it('honors the schema position anchor for separate layouts and preserves every non-position field', () => {
    const before = fixture(), original = structuredClone(before)
    const { snapshot } = editCanvas(before, [
      { type: 'layout', nodeIds: ['a'], position: { x: 1200, y: 2400 } },
      { type: 'layout', nodeIds: ['b'], position: { x: -500, y: 600 } },
    ])
    expect(snapshot.nodes).toEqual([
      { ...before.nodes[0], position: { x: 1200, y: 2400 } },
      { ...before.nodes[1], position: { x: -500, y: 600 } },
    ])
    expect(before).toEqual(original)
  })
  it('keeps legacy x/y anchors and rejects contradictory or invalid positions atomically', async () => {
    const before = fixture(), apply = vi.fn()
    const gateway = { readDoc: async () => before, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    expect(editCanvas(before, [{ type: 'layout', nodeIds: ['a'], x: 0, y: 0 }]).snapshot.nodes[0].position).toEqual({ x: 0, y: 0 })
    expect(editCanvas(before, [{ type: 'layout', nodeIds: ['a'], x: 0, y: 0, position: { x: 0, y: 0 } }]).snapshot.nodes[0].position).toEqual({ x: 0, y: 0 })
    for (const anchor of [
      { x: 20, position: { x: 30, y: 40 } }, { y: 20, position: { x: 30, y: 40 } },
      { position: { x: 1 } }, { position: { x: NaN, y: 0 } }, { position: null },
    ]) {
      await expect(editProjectCanvas(gateway, [{ type: 'update', nodeId: 'a', title: '不应提交' },
        { type: 'layout', nodeIds: ['a', 'b'], ...anchor }])).rejects.toThrow()
    }
    expect(apply).not.toHaveBeenCalled(); expect(before.nodes[0].title).toBe('原名')
  })
  it('reports exact category buckets on mixed-category grouping without applying an earlier layout', async () => {
    const before = fixture(); before.nodes[0].categoryId = 'characters'; before.nodes[1].categoryId = 'scenes'
    const original = structuredClone(before), apply = vi.fn()
    const gateway = { readDoc: async () => before, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    await expect(editProjectCanvas(gateway, [
      { type: 'layout', nodeIds: ['a', 'b'], position: { x: 1000, y: 1000 } },
      { type: 'group', nodeIds: ['a', 'b'], name: '混合组' },
    ])).rejects.toThrow('"characters":["a"],"scenes":["b"]')
    expect(apply).not.toHaveBeenCalled(); expect(before).toEqual(original)
  })
  it('rejects missing/locked targets and invalid geometry without partially applying the batch', async () => {
    const before = fixture(); before.nodes[1].locked = true
    const apply = vi.fn()
    const gateway = { readDoc: async () => before, apply, confirmSpend: async () => null, confirmPlan: async () => true }
    await expect(editProjectCanvas(gateway, [{ type: 'update', nodeId: 'a', title: '不要落盘' }, { type: 'update', nodeId: 'b', title: '锁定' }])).rejects.toThrow('锁定')
    expect(apply).not.toHaveBeenCalled(); expect(before.nodes[0].title).toBe('原名')
    expect(() => editCanvas(before, [{ type: 'update', nodeId: 'missing', title: 'x' }])).toThrow('不存在')
    expect(() => editCanvas(before, [{ type: 'update', nodeId: 'a', position: { x: NaN, y: 1 } }])).toThrow('无效')
  })
  it('passes the exact read baseline to the existing compare-and-apply gateway', async () => {
    const before = fixture(), apply = vi.fn()
    await editProjectCanvas({ readDoc: async () => before, apply, confirmSpend: async () => null, confirmPlan: async () => true }, [{ type: 'update', nodeId: 'a', title: '改名' }])
    expect(apply).toHaveBeenCalledTimes(1); expect(apply.mock.calls[0][1]).toBe(before)
  })
})
