import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatch } from './dispatcher'
import { addNodes, emptyCanvasSnapshot, type CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { createMcpProtocol } from './mcpProtocol'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { sanitizeCanvasChatActivities, type CanvasChatActivity } from '../shared/canvasChat'
import { __resetSpendGrantsForTests, assertAndConsumeSpendGrant } from '../spendGrant'
import type { RunTaskFn } from './core'
import { requestRenderer } from './rendererBridge'
import { VIDEO_ASSET_CATALOG_METHOD } from '../shared/videoAssetCatalogTool'

let projectRoot = ''
vi.mock('../projects/repository', () => ({ readProject: () => null, projectDirById: () => projectRoot, listProjects: () => [], createProject: vi.fn(), saveProject: vi.fn() }))
vi.mock('./rendererBridge', async (importOriginal) => ({
  ...await importOriginal<typeof import('./rendererBridge')>(),
  requestRenderer: vi.fn(async () => { throw new Error('Canvas task must not request a confirmation dialog') }),
}))
vi.mock('./crewDelivery', () => ({ crewDelivery: vi.fn() }))
vi.mock('./crewHandoff', () => ({ readCrewInput: vi.fn() }))
vi.mock('./crewWork', () => ({ crewWork: vi.fn() }))

const releases: Array<() => void> = []
beforeEach(() => { projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-authorization-')) })
afterEach(() => { for (const release of releases.splice(0)) release(); __resetSpendGrantsForTests(); vi.clearAllMocks(); fs.rmSync(projectRoot, { recursive: true, force: true }) })

it('reads the published asset IDs before resolving current canvas names, using only the bound project', async () => {
  const f = fixture()
  const asset = { id: 'look-a', name: '林岚（制服）', canonicalName: '林岚', subject: '林岚', category: 'character', usages: [{ sceneId: '1-4' }] }
  fs.mkdirSync(path.join(projectRoot, '.oxlyc'))
  fs.writeFileSync(path.join(projectRoot, '.oxlyc', 'drama-assets.json'), JSON.stringify({ version: 1, revision: 1, projectId: f.scope.projectId, document: { library: { assets: [asset] } } }))
  const args = { scene: '1-4', offset: 0, limit: 100 }
  const page = { assets: [{ id: 'look-a', name: '林岚（手改的制服名）' }], nextOffset: null }
  vi.mocked(requestRenderer).mockResolvedValueOnce(page)
  expect(await dispatch(VIDEO_ASSET_CATALOG_METHOD, scopedCanvasParams(f.scope, VIDEO_ASSET_CATALOG_METHOD, args), f.context)).toEqual(page)
  expect(requestRenderer).toHaveBeenCalledWith(VIDEO_ASSET_CATALOG_METHOD, { ...args, projectId: f.scope.projectId,
    expectedCanvasId: f.scope.canvasId, assets: [expect.objectContaining({ id: 'look-a', name: asset.name, sceneIds: ['1-4'] })] }, expect.any(Number))
  expect(() => scopedCanvasParams(f.scope, VIDEO_ASSET_CATALOG_METHOD, { projectId: 'another' })).toThrow('其他项目')
  await expect(dispatch(VIDEO_ASSET_CATALOG_METHOD, { projectId: f.scope.projectId }, f.context)).rejects.toThrow('过期')
  expect(f.gateway.apply).not.toHaveBeenCalled()
  expect(f.runTask).not.toHaveBeenCalled()
})

function fixture(onActivity?: (activity: CanvasChatActivity) => void) {
  const scope = { projectId: 'authorization-project', canvasId: 'authorization-canvas' }
  const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'image', title: 'Fixture', prompt: 'Synthetic generation task' }])
  let snapshot: CanvasSnapshot = { ...built.snapshot, capabilityCanvasId: scope.canvasId }
  const activities: CanvasChatActivity[] = [], order: string[] = []
  const release = beginCanvasAssistantTurn(scope, activity => {
    activities.push(activity); if (activity.kind === 'notice') order.push('notice'); onActivity?.(activity)
  })
  releases.push(release)
  const gateway: ProjectGateway = {
    readDoc: vi.fn(async () => structuredClone(snapshot)),
    apply: vi.fn(async next => { snapshot = structuredClone(next) }),
    confirmSpend: vi.fn(async () => null), confirmPlan: vi.fn(async () => false),
  }
  const grants: Array<{ grantId: string; nodeId: string }> = []
  const runTask = vi.fn<RunTaskFn>(async payload => {
    const extras = (payload.request as { extras: { grantId: string; nodeId: string } }).extras
    grants.push(extras); assertAndConsumeSpendGrant(extras.grantId, extras.nodeId)
    order.push('runTask')
    return { status: 'succeeded', assets: [], raw: { text: 'Synthetic response' } }
  })
  const args = { projectId: scope.projectId, nodeId: built.ids[0], intent: 'image', vendor: 'fixture-vendor', modelKey: 'fixture-model' }
  return { scope, gateway, activities, release, runTask, grants, order, args,
    params: scopedCanvasParams(scope, 'generate', args), context: { makeGateway: () => gateway, runTask }, snapshot: () => snapshot }
}

describe('canvas task authorization remains scoped to the active lease', () => {
  it('submits once without confirmation, after a persistable cost notice, through the real MCP and generation path', async () => {
    const f = fixture(), send = vi.fn()
    const protocol = createMcpProtocol({ send, isAppOpen: () => false, allowedMethods: CANVAS_ASSISTANT_METHODS,
      canvasTaskAuthorization: true,
      invoke: (method, args) => dispatch(method, scopedCanvasParams(f.scope, method, args), f.context) })
    const result = await new Promise<Record<string, unknown>>(resolve => {
      protocol.collectResponse(frame => resolve(frame as Record<string, unknown>))
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_generate', arguments: f.args } })
    })
    expect(result).toHaveProperty('result')
    expect(f.runTask).toHaveBeenCalledOnce(); expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
    expect(send.mock.calls.some(([frame]) => frame.method === 'elicitation/create')).toBe(false)
    expect(f.order).toEqual(['notice', 'runTask'])
    expect(f.activities).toHaveLength(1)
    expect(sanitizeCanvasChatActivities(f.activities)).toEqual(f.activities)
    expect(f.activities[0]).toMatchObject({ kind: 'notice', status: 'done', toolName: 'oxlyc_generate',
      references: [{ ...f.scope, kind: 'node', id: f.args.nodeId }] })
    expect(f.activities[0].message).toMatch(/fixture-vendor.*fixture-model.*额度或产生费用/)
    expect(() => assertAndConsumeSpendGrant(f.grants[0].grantId, f.grants[0].nodeId)).toThrow('用尽')
  })

  it('authorizes a reversible node plan only while the current canvas lease is valid', async () => {
    const f = fixture()
    const result = await dispatch('canvas.addNodes', scopedCanvasParams(f.scope, 'canvas.addNodes', {
      nodes: [{ kind: 'text', title: 'First' }, { kind: 'text', title: 'Second' }],
    }), f.context)
    expect(result).toMatchObject({ ids: [expect.any(String), expect.any(String)] })
    expect(f.gateway.confirmPlan).not.toHaveBeenCalled()
    f.release()
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('停止或过期')
    expect(f.runTask).not.toHaveBeenCalled()
  })

  it('rechecks cancellation immediately after the cost notice and does not submit', async () => {
    const f = fixture(activity => { if (activity.kind === 'notice') f.release() })
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('停止或过期')
    expect(f.order).toEqual(['notice']); expect(f.runTask).not.toHaveBeenCalled()
  })

  it('rejects a stopped task after the running canvas update and before runTask', async () => {
    const f = fixture(), apply = f.gateway.apply
    f.gateway.apply = async (snapshot, expected) => {
      await apply(snapshot, expected)
      if (snapshot.nodes.some(node => node.status === 'running')) f.release()
    }
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('停止或过期')
    expect(f.runTask).not.toHaveBeenCalled()
  })

  it('revokes an unconsumed grant when stopped during asynchronous vendor preflight', async () => {
    const f = fixture()
    f.runTask.mockImplementationOnce(async payload => {
      const { grantId, nodeId } = (payload.request as { extras: { grantId: string; nodeId: string } }).extras
      f.release()
      await Promise.resolve()
      assertAndConsumeSpendGrant(grantId, nodeId)
      throw new Error('A stopped task reached the simulated vendor')
    })
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('授权令牌无效')
  })

  it('preserves external gateway approval even while a canvas task has an active lease', async () => {
    const f = fixture()
    const result = await dispatch('canvas.addNodes', { projectId: f.scope.projectId, nodes: [{ kind: 'text' }, { kind: 'text' }] }, f.context)
    expect(result).toEqual({ ids: [], cancelled: true }); expect(f.gateway.confirmPlan).toHaveBeenCalledOnce()
    const external = createMcpProtocol({ send: () => {}, isAppOpen: () => true,
      invoke: (method, args) => dispatch(method, args, f.context) })
    const reply = await new Promise<{ result: { isError: boolean; content: Array<{ text: string }> } }>(resolve => {
      external.collectResponse(frame => resolve(frame as never))
      external.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'oxlyc_generate', arguments: f.args } })
    })
    expect(reply.result.isError).toBe(true); expect(reply.result.content[0].text).toContain('缺少授权令牌')
    expect(f.gateway.confirmSpend).toHaveBeenCalledOnce(); expect(f.activities).toEqual([])
  })

  it('does not grant a switched canvas or accept the music analysis scope', async () => {
    const f = fixture(), read = f.gateway.readDoc
    f.gateway.readDoc = async () => ({ ...await read(), capabilityCanvasId: 'another-canvas' })
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('画布已切换')
    expect(f.runTask).not.toHaveBeenCalled(); expect(f.activities).toEqual([])
    expect(() => beginCanvasAssistantTurn({ projectId: 'music-workbench', canvasId: 'music-analysis', scope: 'music' })).toThrow('非画布任务')
  })
})
