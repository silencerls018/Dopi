// 能力核 · 方法路由（单一真相源）。
// RPC 传输（rpcServer）与 headless host（host）共用这一份 method→core 映射，杜绝两份路由漂移（P1）。
import {
  addProjectAssetGroups,
  addProjectNodes,
  connectProjectNodes,
  createNamedProject,
  deleteProjectNodes,
  generateOnProject,
  listAllProjects,
  listAvailableModels,
  readProjectCanvas,
  setProjectNodePrompt,
  type FetchTaskResultFn,
  type GenerateInput,
  type RunTaskFn,
} from './core'
import { listSkillSummaries, readSkillContent } from '../skills/skillStore'
import type { ProjectGateway } from './gateway'
import { crewDelivery } from './crewDelivery'
import { readCrewInput } from './crewHandoff'
import { crewWork } from './crewWork'
import { editProjectCanvas } from './canvasEditing'
import { requestRenderer } from './rendererBridge'
import { VIDEO_ASSET_CATALOG_METHOD } from '../shared/videoAssetCatalogTool'
import { readDramaVideoAssets } from '../dramaAssets/videoAssetDirectory'
import { projectDirById } from '../projects/repository'
import { askCanvasUser, assertCanvasAssistantAction, assertCanvasAssistantTurn, authorizeCanvasAssistantSpend } from './canvasAssistantScope'
import { deliverSavedGeneration, listPendingGenerationDeliveries, readGenerationDelivery } from './generationDeliveries'

export class RpcError extends Error {
  constructor(message: string, readonly httpStatus: number) {
    super(message)
  }
}

export function projectIdOf(params: Record<string, unknown>): string {
  return typeof params.projectId === 'string' ? params.projectId : ''
}

/**
 * makeGateway：按 projectId 解析该用哪个网关——A 模式（app 开着且该项目正打开）→ 渲染层网关（实时）；
 * 否则 → 磁盘网关（直写盘）。rpcServer 据 isProjectOpen + 渲染层可达性提供；headless host 恒磁盘网关。
 */
export type DispatchContext = {
  runTask: RunTaskFn
  fetchTaskResult?: FetchTaskResultFn
  makeGateway: (projectId: string) => ProjectGateway
}

export async function dispatch(method: string, params: Record<string, unknown>, ctx: DispatchContext): Promise<unknown> {
  if (params.canvasAssistantLease) {
    assertCanvasAssistantAction(params, method)
    const { runTask, fetchTaskResult } = ctx
    ctx = { ...ctx,
      runTask: payload => { assertCanvasAssistantAction(params, 'generate'); return runTask(payload) },
      ...(fetchTaskResult ? { fetchTaskResult: payload => { assertCanvasAssistantTurn(params); return fetchTaskResult(payload) } } : {}),
    }
  }
  if (typeof params.expectedCanvasId === 'string') {
    const boundCanvasId = params.canvasAssistantLease ? params.expectedCanvasId : undefined
    const makeGateway = ctx.makeGateway
    ctx = { ...ctx, makeGateway: (projectId) => {
      const gateway = makeGateway(projectId)
      let baseline: Awaited<ReturnType<ProjectGateway['readDoc']>> | undefined
      const readDoc = async () => {
        if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
        const snapshot = await gateway.readDoc(boundCanvasId)
        if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
        if (snapshot.capabilityCanvasId !== params.expectedCanvasId) throw new Error('当前画布已切换，请在目标画布重新发送请求')
        baseline = snapshot
        return snapshot
      }
      return { ...gateway, readDoc,
        ...(gateway.markGenerationPending ? { markGenerationPending: async (delivery, message) => {
          await readDoc()
          if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
          if (delivery.canvasId !== params.expectedCanvasId) throw new Error('生成结果不属于绑定画布')
          await gateway.markGenerationPending!(delivery, message, boundCanvasId)
        } } satisfies Partial<ProjectGateway> : {}),
        ...(gateway.deliverGeneration ? { deliverGeneration: async (delivery) => {
          await readDoc()
          if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
          if (delivery.canvasId !== params.expectedCanvasId) throw new Error('生成结果不属于绑定画布')
          return gateway.deliverGeneration!(delivery, boundCanvasId)
        } } satisfies Partial<ProjectGateway> : {}),
        ...(params.canvasAssistantLease ? {
          confirmPlan: async () => { await readDoc(); assertCanvasAssistantTurn(params); return true },
          confirmSpend: async (info) => { await readDoc(); return authorizeCanvasAssistantSpend(params, info) },
        } satisfies Partial<ProjectGateway> : {}),
        apply: async (snapshot, expected) => {
        const before = expected || baseline || await readDoc()
        for (const node of before.nodes.filter(node => node.locked)) {
          if (JSON.stringify(node) !== JSON.stringify(snapshot.nodes.find(item => item.id === node.id))
            || JSON.stringify(before.edges.filter(edge => edge.target === node.id)) !== JSON.stringify(snapshot.edges.filter(edge => edge.target === node.id))) {
            throw new Error(`节点已锁定，请先在画布解锁: ${node.title || node.id}`)
          }
        }
        await readDoc()
        if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
        await gateway.apply(snapshot, before, boundCanvasId)
      } }
    } }
  }
  switch (method) {
    case 'ping':
      return { ok: true }
    case 'project.list':
      return { projects: listAllProjects() }
    case 'project.create':
      return createNamedProject(typeof params.name === 'string' ? params.name : undefined)
    case 'models.list':
      return { models: listAvailableModels() }
    case 'skills.list':
      // 导演/编剧技能库元数据（渐进披露，不含正文）。供 MCP 脊柱 resources/prompts 列表。
      return { skills: listSkillSummaries() }
    case 'skills.read':
      // 按 name/directoryName 读一个技能正文。找不到 ⇒ null（协议层转 error）。
      return readSkillContent(String(params.name || params.directoryName || ''))
    case 'canvas.read':
      return readProjectCanvas(ctx.makeGateway(projectIdOf(params)))
    case 'canvas.ask':
      return askCanvasUser(params)
    case VIDEO_ASSET_CATALOG_METHOD: {
      assertCanvasAssistantAction(params, method)
      const projectId = projectIdOf(params)
      const root = projectDirById(projectId)
      if (!root) throw new Error('找不到本次会话绑定的项目')
      const assets = readDramaVideoAssets(root, projectId)
      const result = await requestRenderer(method, { projectId, expectedCanvasId: params.expectedCanvasId, assets,
        scene: params.scene, offset: params.offset, limit: params.limit }, 20000)
      assertCanvasAssistantTurn(params)
      return result
    }
    case 'canvas.scene':
      assertCanvasAssistantAction(params, method)
      return requestRenderer(method, { projectId: params.projectId, expectedCanvasId: params.expectedCanvasId, request: params.request }, 20000)
    case 'canvas.edit':
      return editProjectCanvas(ctx.makeGateway(projectIdOf(params)), params.operations)
    case 'canvas.control':
      if (!['undo', 'redo', 'select'].includes(String(params.action))) throw new Error('未知画布控制操作')
      return requestRenderer('canvas.control', params, 10000)
    case 'crew.submit':
      return crewDelivery('submit', params, ctx.makeGateway(projectIdOf(params)))
    case 'crew.work':
      return crewWork(params, ctx.makeGateway(projectIdOf(params)))
    case 'crew.source':
      return readCrewInput(params)
    case 'crew.status':
      return crewDelivery('status', params, ctx.makeGateway(projectIdOf(params)))
    case 'crew.retry':
      return crewDelivery('retry', params, ctx.makeGateway(projectIdOf(params)))
    case 'canvas.addNodes':
      return addProjectNodes(ctx.makeGateway(projectIdOf(params)), Array.isArray(params.nodes) ? (params.nodes as never[]) : [], projectIdOf(params))
    case 'canvas.addAssetGroups':
      return addProjectAssetGroups(
        ctx.makeGateway(projectIdOf(params)),
        Array.isArray(params.groups) ? (params.groups as never[]) : [],
      )
    case 'canvas.connect':
      return connectProjectNodes(ctx.makeGateway(projectIdOf(params)), Array.isArray(params.connections) ? (params.connections as never[]) : [])
    case 'canvas.setPrompt':
      return setProjectNodePrompt(
        ctx.makeGateway(projectIdOf(params)),
        String(params.nodeId || ''),
        String(params.prompt || ''),
        typeof params.title === 'string' ? params.title : undefined,
      )
    case 'canvas.deleteNodes':
      return deleteProjectNodes(ctx.makeGateway(projectIdOf(params)), Array.isArray(params.nodeIds) ? (params.nodeIds as string[]) : [])
    case 'generate':
      return generateOnProject(params as unknown as GenerateInput, ctx.makeGateway(projectIdOf(params)), ctx.runTask, ctx.fetchTaskResult)
    case 'generation.pending': {
      const snapshot = await ctx.makeGateway(projectIdOf(params)).readDoc()
      return { deliveries: listPendingGenerationDeliveries(projectIdOf(params), snapshot.capabilityCanvasId || 'legacy') }
    }
    case 'generation.retry':
      return deliverSavedGeneration(readGenerationDelivery(projectIdOf(params), String(params.deliveryId || '')), ctx.makeGateway(projectIdOf(params)))
    default:
      throw new RpcError(`未知方法: ${method}`, 404)
  }
}
