import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { handleCapabilityApply } from '../capability/capabilityApplyHandler'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { sceneCanvasTool, type SceneCanvasRequest } from '../../../electron/shared/sceneCanvasTool'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createDefaultWorkbenchProjectPayload, workbenchProjectPayloadSchema } from './projectRecordSchema'
import { releaseProjectCanvases, switchProjectCanvas, useProjectCanvasStore } from './projectCanvasStore'
import { restoreWorkbenchProjectPayload, setActiveWorkbenchProjectSaveTarget } from './workbenchProjectSession'

const projectId = 'scene-routing-test'
const active = 'canvas-1-1'
let dir: string
const execute = (request: SceneCanvasRequest, expectedCanvasId = active) =>
  handleCapabilityApply('canvas.scene', { ...sceneCanvasTool.build({ projectId, ...request }), expectedCanvasId })
const video = (id: string) => ({ id, kind: 'video' as const, title: id, prompt: '原始提示词', position: { x: 42, y: 10 } })
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dopi-scene-test-'))
  const payload = createDefaultWorkbenchProjectPayload()
  payload.generationCanvas = { nodes: [video('v1'), video('v2'), video('stay')], groups: [],
    edges: [{ id: 'edge', source: 'v1', target: 'v2', mode: 'first_frame' }] }
  restoreWorkbenchProjectPayload(payload, projectId)
  setActiveWorkbenchProjectSaveTarget({
    projectId, projectName: '测试项目', canPersist: () => true, onSaved: vi.fn(),
    saveProject: async (id, value, name) => {
      writeFileSync(join(dir, 'project.json'), JSON.stringify(value))
      return { id, name, version: 1, createdAt: 1, updatedAt: 1, payload: value }
    },
  })
})
afterEach(() => {
  setActiveWorkbenchProjectSaveTarget(null)
  releaseProjectCanvases()
  rmSync(dir, { recursive: true, force: true })
})

it('routes scenes 03–20, reuses a padded scene, and reopens the project with exactly one copy of each node', async () => {
  await execute({ action: 'place', scene: '1-03' })
  for (let n = 3; n <= 20; n++) {
    const request = { action: 'place' as const, scene: '1-' + n,
      ...(n === 3 ? { nodeIds: ['v1', 'v2'] } : {}),
      drafts: [{ key: 'shot-a', title: 'SCENE ' + n, prompt: '场次 ' + n, modelKey: 'video-model', params: { duration: 8 } }] }
    await execute(request)
    expect(await execute(request)).toMatchObject({ changed: false, nodeCount: n === 3 ? 3 : 1 })
  }
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(active)
  const disk = workbenchProjectPayloadSchema.parse(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')))
  releaseProjectCanvases()
  restoreWorkbenchProjectPayload({ ...createDefaultWorkbenchProjectPayload(), ...disk } as ReturnType<typeof createDefaultWorkbenchProjectPayload>, projectId)
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.id)).toEqual(['stay'])
  expect(useProjectCanvasStore.getState().canvases).toHaveLength(19)
  const scene = useProjectCanvasStore.getState().canvases.find(c => c.name === '1-03')!
  expect(await execute({ action: 'list', scene: '1-3' })).toMatchObject({ canvasId: scene.id, entries: [{ id: 'v1' }, { id: 'v2' }, { title: 'SCENE 3' }] })
  expect(switchProjectCanvas(scene.id)).toBe(true)
  expect(useGenerationCanvasStore.getState().nodes).toMatchObject([
    { id: 'v1', prompt: '原始提示词' }, { id: 'v2' }, { prompt: '场次 3', meta: { modelKey: 'video-model', duration: 8 } },
  ])
  expect(useGenerationCanvasStore.getState().edges).toMatchObject([{ id: 'edge', source: 'v1', target: 'v2', mode: 'first_frame' }])
})

it('keeps the source and scene list intact for incomplete connections, unknown IDs, locked nodes and a stale conversation', async () => {
  for (const ids of [['v1'], ['stay', 'missing']]) {
    await expect(execute({ action: 'place', scene: '1-3', nodeIds: ids })).rejects.toThrow()
  }
  useGenerationCanvasStore.getState().updateNode('stay', { locked: true })
  await expect(execute({ action: 'place', scene: '1-3', nodeIds: ['stay'] })).rejects.toThrow('锁定')
  await expect(execute({ action: 'place', scene: '1-3' }, 'another-canvas')).rejects.toThrow('切换')
  expect(useProjectCanvasStore.getState().canvases).toHaveLength(1)
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.id)).toEqual(['v1', 'v2', 'stay'])
})

it('keeps unrelated edits undoable without bringing transferred nodes or their links back', async () => {
  const store = useGenerationCanvasStore.getState()
  store.updateNode('stay', { title: '留下的镜头已改名' })
  await execute({ action: 'place', scene: '1-4', nodeIds: ['v1', 'v2'] })
  useGenerationCanvasStore.getState().undo()
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['stay'])
  expect(useGenerationCanvasStore.getState().edges).toHaveLength(0)
  useGenerationCanvasStore.getState().redo()
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['留下的镜头已改名'])
  expect(await execute({ action: 'list', scene: '1-4' })).toMatchObject({ entries: [{ id: 'v1' }, { id: 'v2' }] })
})

it('applies background edits and generation to the bound scene, including after reopening the project', async () => {
  await execute({ action: 'place', scene: '1-2', drafts: [{ key: 'other', title: '另一场', prompt: '另一场的镜头' }] })
  const other = useProjectCanvasStore.getState().canvases[1]
  switchProjectCanvas(other.id)
  const store = useGenerationCanvasStore.getState()
  store.selectNode(store.nodes[0].id)
  const foreground = store.readDocumentSnapshot()
  const selected = useGenerationCanvasStore.getState().selectedNodeIds
  const scope = { projectId, targetCanvasId: active }
  const expected = await handleCapabilityApply('canvas.read-doc', scope) as GenerationCanvasSnapshot
  const next = { ...expected, nodes: expected.nodes.map(n => n.id === 'stay' ? { ...n, title: '原场新标题' } : n) }
  await handleCapabilityApply('canvas.apply', { ...scope, expected, snapshot: next })
  await expect(handleCapabilityApply('canvas.apply', { ...scope, expected, snapshot: expected })).rejects.toThrow('画布已变化')
  const delivery = { id: 'done-run', projectId, canvasId: active, nodeId: 'stay', expectedResultId: null, expectedRunId: null,
    results: [{ id: 'result', type: 'video', url: 'asset.mp4', createdAt: 1 }] }
  const receipt = await handleCapabilityApply('canvas.generation-result', { ...scope, delivery })
  expect(receipt).toMatchObject({ resultIds: ['result'] })
  expect(await handleCapabilityApply('canvas.generation-result', { ...scope, delivery })).toEqual(receipt)
  expect(useGenerationCanvasStore.getState().readDocumentSnapshot()).toEqual(foreground)
  expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(selected)
  await expect(handleCapabilityApply('canvas.read-doc', { projectId, targetCanvasId: 'deleted' })).rejects.toThrow()
  const disk = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'))
  restoreWorkbenchProjectPayload(disk, projectId)
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(other.id)
  switchProjectCanvas(active)
  expect(useGenerationCanvasStore.getState().nodes.find(n => n.id === 'stay')).toMatchObject({ title: '原场新标题', result: { id: 'result' } })
})

it('allows an explicit scene transfer from an inactive source without losing foreground edits or duplicating nodes on undo', async () => {
  await execute({ action: 'place', scene: '1-2', drafts: [{ key: 'other', title: '原有镜头', prompt: '原文' }] })
  const other = useProjectCanvasStore.getState().canvases[1]
  switchProjectCanvas(other.id)
  const store = useGenerationCanvasStore.getState()
  const local = store.nodes[0].id
  store.updateNode(local, { title: '我改过标题' })
  await expect(execute({ action: 'list' })).resolves.toMatchObject({ activeCanvasId: active })
  await execute({ action: 'place', scene: '1-2', nodeIds: ['v1', 'v2'] })
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['我改过标题', 'v1', 'v2'])
  useGenerationCanvasStore.getState().undo()
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['原有镜头', 'v1', 'v2'])
  expect(useGenerationCanvasStore.getState().edges.map(e => e.id)).toEqual(['edge'])
  switchProjectCanvas(active)
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.id)).toEqual(['stay'])
})
