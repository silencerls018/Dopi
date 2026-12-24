import { afterEach, expect, it, vi } from 'vitest'
import { checkCanvasConnections } from '../../src/workbench/capability/checkCanvasConnections'
import { encodeMention } from '../shared/promptMentions'
import { beginCanvasAssistantTurn, resolveCanvasRequest, scopedCanvasParams } from './canvasAssistantScope'
import { editCanvas, editProjectCanvas } from './canvasEditing'
import { deleteNodes, type CanvasSnapshot } from './canvasGraph'
import { dispatch } from './dispatcher'
import * as renderer from './rendererBridge'

const fixture = (): CanvasSnapshot => ({
  capabilityCanvasId: 'C',
  nodes: ['A', 'B', 'X'].map(id => ({ id, title: id, kind: 'image', position: { x: 0, y: 0 },
    ...(id !== 'X' && { groupId: 'G' }) })),
  groups: [{ id: 'G', nodeIds: ['A', 'B'], name: '角色', categoryId: 'shots', createdAt: 1, updatedAt: 1 }],
  edges: [{ id: 'E', source: 'A', target: 'B' }, { id: 'F', source: 'B', target: 'X', order: 8 }],
})

const releases: (() => void)[] = []
afterEach(() => {
  releases.splice(0).forEach(release => release())
  vi.restoreAllMocks()
})

function turn(nodeIds: string[] = ['A', 'B'], before = fixture(), review = true) {
  const message = '调整这些节点的连线、分组和标题'
  const scope = { projectId: 'fixture', canvasId: 'C', threadId: 'edit' }
  releases.push(beginCanvasAssistantTurn({ ...scope, agent: 'hermes', message }))
  let scene = before
  const apply = vi.fn(async (next: CanvasSnapshot) => { scene = next })
  const gateway = { readDoc: async () => scene, apply, confirmSpend: async () => null, confirmPlan: async () => true }
  const call = (method: string, params: Record<string, unknown>) => dispatch(method,
    scopedCanvasParams(scope, method, params), { makeGateway: () => gateway, runTask: vi.fn() })
  if (review) resolveCanvasRequest(scopedCanvasParams(scope, 'canvas.resolveRequest', {
    userQuote: message, effects: ['edit', 'layout', 'connect'], target: nodeIds.join(' 和 '), nodeIds,
  }))
  return { current: () => scene, apply, edit: (operations: unknown[]) => call('canvas.edit', { operations }),
    connect: (connections: unknown[]) => call('canvas.connect', { connections }) }
}

it('reviews actual edge and group destinations without requiring made-up nodeIds', async () => {
  const t = turn()
  await t.edit([{ type: 'disconnect', edgeIds: ['E'] }, { type: 'rename_group', groupId: 'G', name: '定稿' }])
  expect(t.current().edges.map(edge => edge.id)).toEqual(['F'])
  expect(t.current().groups?.[0].name).toBe('定稿')
  await t.edit([{ type: 'ungroup', groupId: 'G' }])
  expect(t.current().groups).toEqual([])
  expect(t.apply).toHaveBeenCalledTimes(2)
})

it.each([
  { type: 'disconnect', edgeIds: ['E'] }, { type: 'rename_group', groupId: 'G', name: '错组' },
  { type: 'ungroup', groupId: 'G' }, { type: 'group', groupId: 'G', name: '错组' },
])('blocks a false node list masking $type in a mixed atomic batch', async op => {
  const t = turn(['A'])
  await expect(t.edit([{ type: 'update', nodeId: 'A', title: '不应写入' }, { ...op, nodeIds: ['A'] }])).rejects.toThrow()
  expect(t.apply).not.toHaveBeenCalled()
  expect(t.current()).toEqual(fixture())
})

it('checks legacy one-sided membership and nested groups before renaming a parent', async () => {
  const before = fixture()
  before.groups![0].nodeIds = ['A']
  before.groups!.push({ ...before.groups![0], id: 'parent', nodeIds: [] })
  before.groups![0].parentGroupId = 'parent'
  const t = turn(['A'], before)
  await expect(t.edit([{ type: 'rename_group', groupId: 'parent', name: '错组' }])).rejects.toThrow()
  expect(t.apply).not.toHaveBeenCalled()
})

it('does not demand review of already deleted IDs left in an older group', async () => {
  const before = fixture()
  before.groups![0].nodeIds.push('removed')
  const t = turn(['A', 'B'], before)
  await t.edit([{ type: 'rename_group', groupId: 'G', name: '新名字' }])
  expect(t.current().groups?.[0].name).toBe('新名字')
})

function groupLink() {
  const before = fixture()
  before.groups![0].outputLinks = [{ targetNodeId: 'X' }]
  before.edges[1].viaGroupId = 'G'
  before.edges.push({ id: 'sibling', source: 'A', target: 'X', viaGroupId: 'G' })
  return before
}

it('requires all endpoints of a visible group wire even when only one edge id was given', async () => {
  const t = turn(['B', 'X'], groupLink())
  await expect(t.edit([{ type: 'disconnect', edgeIds: ['F'] }])).rejects.toThrow()
  expect(t.apply).not.toHaveBeenCalled()
  expect(t.current()).toEqual(groupLink())
})

it('removes all group wires and their declaration without touching manual wires', async () => {
  const t = turn(['A', 'B', 'X'], groupLink())
  await expect(t.edit([{ type: 'disconnect', edgeIds: ['F'] }])).resolves.toMatchObject({
    results: [{ deletedEdgeIds: ['F', 'sibling'] }],
  })
  expect(t.current().edges.map(edge => edge.id)).toEqual(['E'])
  expect(t.current().groups?.[0].outputLinks).toBeUndefined()
})

it('adds to a named group without removing other members, including a locked one', async () => {
  const before = fixture()
  before.nodes[1].locked = true
  const t = turn(['X'], before)
  await t.edit([{ type: 'group', groupId: 'G', nodeIds: ['X'] }])
  expect(t.current().groups?.[0].nodeIds).toEqual(['A', 'B', 'X'])
  expect(t.current().nodes.map(node => node.groupId)).toEqual(['G', 'G', 'G'])
})

it('requires review even when a caller omits the preflight flag', async () => {
  const t = turn(['A', 'B'], fixture(), false)
  await expect(t.edit([{ type: 'disconnect', edgeIds: ['E'] }])).rejects.toMatchObject({ reason: 'review_required' })
  expect(t.apply).not.toHaveBeenCalled()
})

it('guards geometry against group locks and pending tasks without freezing title edits', async () => {
  const before = fixture()
  before.groups![0].layoutLocked = true
  const update = { type: 'update', nodeId: 'A', position: { x: 50, y: 100 } }
  expect(() => editCanvas(before, [update])).toThrow('锁定')
  expect(() => editCanvas(before, [{ type: 'ungroup', groupId: 'G' }, update])).toThrow('锁定')
  expect(editCanvas(before, [{ type: 'update', nodeId: 'A', title: '主角' }]).snapshot.nodes[0].title).toBe('主角')
  before.groups![0].layoutLocked = false
  before.capabilityLayout = { busyNodeIds: ['A'], sizes: {} }
  const gateway = { readDoc: vi.fn(async () => before), apply: vi.fn(), confirmSpend: async () => null, confirmPlan: async () => true }
  await expect(editProjectCanvas(gateway, [{ type: 'update', nodeId: 'A', size: { width: 380, height: 100 } }]))
    .rejects.toMatchObject({ reason: 'layout_protected' })
  expect(gateway.readDoc).toHaveBeenCalledWith(undefined, { forLayout: true })
  expect(gateway.apply).not.toHaveBeenCalled()
})

it('restores editable mentions on loss of the last source and drops obsolete group links', () => {
  const before = fixture()
  const url = 'oxlyc-local://asset/P/.oxlyc/media/image.png', name = '林岚'
  const prompt = '[素材引用]\n' + encodeMention(url) + ' ' + name + ' ；'
  const row = { name, nodeId: 'A', canvasId: 'C' }
  Object.assign(before.nodes[0], { title: name, result: { type: 'image', url } })
  Object.assign(before.nodes[1], { kind: 'video', prompt, meta: {
    videoAssetBindings: [{ ...row, id: 'L', tag: name, imageUrl: url }],
    magicReferenceBindings: [{ ...row, url, ordinal: 0, addedName: true }],
  } })
  Object.assign(before.groups![0], { inputLinks: [{ sourceNodeId: 'A' }, { sourceNodeId: 'X' }], outputLinks: [{ targetNodeId: 'A' }] })
  const { snapshot } = deleteNodes(before, ['A'])
  expect(snapshot.nodes[0]).toMatchObject({ prompt: '[素材引用]\n@林岚 ；', meta: {
    videoAssetBindings: [], magicReferenceBindings: [], magicReferencePendingChoices: [{ name, mediaKind: 'image' }],
  } })
  expect(snapshot.groups?.[0]).toMatchObject({ nodeIds: ['B'], inputLinks: [{ sourceNodeId: 'X' }], outputLinks: [] })
  expect(before.nodes[1].prompt).toBe(prompt)
  before.nodes[2].result = before.nodes[0].result
  before.edges.push({ id: 'other', source: 'X', target: 'B' })
  expect(deleteNodes(before, ['A']).snapshot.nodes[0].prompt).toBe(prompt)
})

it('uses desktop connection rules, keeps supported wires and reports skipped inputs', async () => {
  const bridge = vi.spyOn(renderer, 'requestRenderer').mockImplementation(async (op, data) => {
    expect(op).toBe('canvas.check-connections')
    return checkCanvasConnections(data as Record<string, unknown>)
  })
  const before = fixture()
  before.nodes[0].meta = { archetype: { id: 'imagen-4' } }
  before.nodes[1].kind = 'asset'
  before.nodes[1].result = { type: 'video', url: 'local-video' }
  before.nodes.push({ id: 'T', kind: 'text', title: '文字', position: { x: 0, y: 0 } })
  const t = turn(['A', 'B', 'X', 'T'], before)
  const result = await t.connect([
    { source: 'X', target: 'A' }, { source: 'B', target: 'A' },
    { source: 'T', target: 'X', mode: 'bad' }, { source: 'T', target: 'X' },
  ])
  expect(result).toMatchObject({ edgeIds: [expect.any(String)], skipped: [
    { reason: expect.stringContaining('模型') }, { reason: expect.stringContaining('方向') }, { reason: expect.stringContaining('类型无效') },
  ] })
  expect(t.current().edges.at(-1)).toMatchObject({ source: 'T', target: 'X', order: 9 })
  expect(bridge).toHaveBeenCalledTimes(1)
  expect(t.apply).toHaveBeenCalledTimes(1)
})

it.each([true, false])('keeps separately owned chips and uploads for the same file (wire present %s)', hasWire => {
  const before = fixture(), url = 'asset://same-file', marker = encodeMention(url)
  before.nodes[0].result = { type: 'image', url }
  const binding = { url, canvasId: 'C', nodeId: 'A', name: '角色', ordinal: 0, addedName: true }
  const other = { ...binding, canvasId: 'another', ordinal: 1 }
  Object.assign(before.nodes[1], { kind: 'video', prompt: marker + ' 角色；' + marker + '；' + marker,
    meta: { magicReferenceBindings: [binding, other] } })
  if (!hasWire) before.edges = []
  const result = deleteNodes(before, ['A']).snapshot.nodes[0]
  expect(result.prompt).toBe('@角色；' + marker + '；' + marker)
  expect(result.meta?.magicReferenceBindings).toEqual([{ ...other, ordinal: 0 }])
})

it('refuses to write if the connection checker returns an incomplete answer', async () => {
  vi.spyOn(renderer, 'requestRenderer').mockResolvedValue([])
  const t = turn()
  await expect(t.connect([{ source: 'B', target: 'A' }])).rejects.toThrow('连线能力')
  expect(t.apply).not.toHaveBeenCalled()
})
