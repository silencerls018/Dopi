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
import { createRendererGateway, type ProjectGateway } from './gateway'
import { crewDelivery } from './crewDelivery'
import { readCrewInput } from './crewHandoff'
import { crewWork } from './crewWork'
import { editProjectCanvas } from './canvasEditing'
import { canvasLockConflict, canvasMutationOptions, type CanvasMutationOptions } from './canvasMutation'
import { withCanvasEditGraph } from '../shared/canvasEditTargets'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { findCanvasNodes } from './findCanvasNodes'
import { readCanvasContext } from './canvasContext'
import { isRendererAvailable, requestRenderer } from './rendererBridge'
import { checkProjectConnections } from './checkProjectConnections'
import { canvasControlActions } from '../shared/canvasControl'
import { liveSceneRequest } from '../shared/liveCanvasScenes'
import { runProjectSceneTool } from './projectSceneTool'
import { deleteSubprojectIds } from '../shared/deleteSubprojectsTool'
import { assertShotBlockingDraft, generationModelControls } from '../shared/shotBlockingDraft'
import { getShotBlockingModelPreferences } from '../settings/shotBlockingModelPreferences'
import { selectedAssistantShotModel } from './assistantShotModel'
import type { ShotModelIdentity, ShotModelPhase } from '../shared/shotBlockingModelChoice'
import { parseShotBlockingRpc, sceneShotOperations, STAGE_SHOT_BLOCKING, REUSE_SHOT_BLOCKING, type ShotOperation } from '../shared/shotBlockingWorkflow'
import { sceneCanvasRequest } from '../shared/sceneCanvasTool'
import { ShotWriteBlockedError, writeShotBlocking } from './shotBlockingWorkflow'
import { BOT_SHOT_METHOD } from '../bots/shotBlockingTool'
import { runBotShotBlocking } from '../bots/projectShotBlocking'
import { assertAssistantShotSpend } from './shotBlockingSpend'
import { adoptShotDelivery } from './adoptShotDelivery'
import { reconcileShotClaim } from './reconcileShotClaim'
import { VIDEO_ASSET_CATALOG_METHOD } from '../shared/videoAssetCatalogTool'
import { readDramaVideoAssets } from '../dramaAssets/videoAssetDirectory'
import { projectDirById } from '../projects/repository'
import { askCanvasUser, assertCanvasAssistantAction, assertCanvasAssistantTurn, assertCanvasAssistantWrite, authorizeCanvasAssistantSpend, canLocateProjectNodes, canvasAssistantShotModel, canvasCardGeneration, canvasDraftCategory, canvasTurnSelection } from './canvasAssistantScope'
import { deliverSavedGeneration, listPendingGenerationDeliveries, readGenerationDelivery } from './generationDeliveries'
import { generationTask, localGenerationStatus } from './generationTask'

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
  projectBotShots?: boolean
  fetchTaskResult?: FetchTaskResultFn
  makeGateway: (projectId: string) => ProjectGateway
  isProjectOpen?: (projectId: string) => boolean
}

export async function dispatch(method: string, params: Record<string, unknown>, ctx: DispatchContext): Promise<unknown> {
  // The versioned RPC names keep an older desktop from ignoring a preview or a write precondition.
  if ((method === 'canvas.edit.v2' || method === 'canvas.deleteNodes.v2') &&
      params.dryRun === undefined && params.ifRevision === undefined)
    throw new RpcError('缺少 dryRun 或 ifRevision，未执行画布修改。', 400)
  if (method === 'canvas.read.v2' || method === 'canvas.edit.v2' || method === 'canvas.deleteNodes.v2')
    method = method.slice(0, -3)
  const reviewChange: NonNullable<CanvasMutationOptions['reviewPreview']> = (before, after) => {
    if (!params.canvasAssistantLease) return
    assertCanvasAssistantAction(method === 'canvas.edit' ? withCanvasEditGraph(params, before, after) : params, method)
    assertCanvasAssistantWrite(params, before, after)
  }
  if (params.canvasAssistantLease) {
    // Direct provider calls must use the same graph review as the scoped MCP route.
    if (method === 'canvas.edit' || method === 'canvas.connect') params = { ...params, canvasIntentCheck: true }
    assertCanvasAssistantAction(params, method)
    const { runTask, fetchTaskResult } = ctx
    ctx = { ...ctx,
      runTask: payload => { assertCanvasAssistantAction(params, 'generate'); return runTask(payload) },
      ...(fetchTaskResult ? { fetchTaskResult: payload => { assertCanvasAssistantTurn(params); return fetchTaskResult(payload) } } : {}),
    }
  }
  let nodeCanvasId: string | undefined
  let shotOperations: ShotOperation[] | undefined
  let openingModel:ShotModelIdentity|undefined
  if (method === 'canvas.reconcileShotClaim') {
    if (params.canvasAssistantLease) throw new Error('逐镜付费重试须由用户在本机明确确认。')
    return reconcileShotClaim(ctx.makeGateway(projectIdOf(params)),params)
  }
  if (method === 'canvas.adoptShotDelivery') {
    if (params.canvasAssistantLease) throw new Error('采用历史交付须由用户明确确认。')
    return adoptShotDelivery(ctx.makeGateway(projectIdOf(params)), params)
  }
  if (method === STAGE_SHOT_BLOCKING || method === REUSE_SHOT_BLOCKING) {
    const parsed = parseShotBlockingRpc(method, params)
    nodeCanvasId = parsed.targetCanvasId
    shotOperations = parsed.drafts
  } else if (method === 'canvas.scene') {
    assertCanvasAssistantAction(params, method)
    const request = sceneCanvasRequest.parse(params.request)
    shotOperations = sceneShotOperations(request)
    if (!shotOperations && request.action==='place') {
      for (const draft of request.drafts ?? []) {
        if (draft.blockingForVideoNodeId) openingModel=canvasAssistantShotModel(params,'initial',draft)
      }
    }
    if (shotOperations && request.action === 'place') {
      const listing = await runProjectSceneTool('canvas.scene', { projectId: projectIdOf(params), expectedCanvasId: params.expectedCanvasId,
        request: { action: 'list', scene: request.scene } }, params, ctx.isProjectOpen) as { canvasId?: string }
      assertCanvasAssistantAction(params, method)
      if (!listing?.canvasId) throw new Error('逐镜站位只能修改本项目的已有场次。')
      nodeCanvasId = listing.canvasId
    }
  }
  if (shotOperations && typeof params.expectedCanvasId === 'string' && nodeCanvasId !== params.expectedCanvasId &&
      (!params.canvasAssistantLease || !canLocateProjectNodes(params))) throw new Error('目标画布与本次绑定的画布不同')
  if (method === 'canvas.read' || method === 'canvas.setPrompt' || method === 'canvas.deleteNodes') {
    if (method !== 'canvas.deleteNodes' && (method === 'canvas.setPrompt' || params.nodeId !== undefined) && (typeof params.nodeId !== 'string' || !params.nodeId.trim()))
      throw new Error('请提供有效的节点 ID')
    if (method === 'canvas.setPrompt' && typeof params.prompt !== 'string') throw new Error('请提供节点完整的提示词正文')
    const originOnly = typeof params.expectedCanvasId === 'string' && (!params.canvasAssistantLease || !canLocateProjectNodes(params))
    if (params.targetCanvasId !== undefined) {
      if (typeof params.targetCanvasId !== 'string' || !params.targetCanvasId.trim()) throw new Error('targetCanvasId 必须是有效的画布 ID')
      nodeCanvasId = params.targetCanvasId
    }
    if (originOnly) {
      if (nodeCanvasId && nodeCanvasId !== params.expectedCanvasId) throw new Error('目标画布与本次绑定的画布不同')
    } else if (method !== 'canvas.deleteNodes' && !nodeCanvasId && typeof params.nodeId === 'string' && params.nodeId) {
      const projectGateway = ctx.makeGateway(projectIdOf(params))
      try {
        nodeCanvasId = await projectGateway.locateNode?.(params.nodeId)
      } catch (error) {
        // This lookup precedes the write. Scope these refusals to the prompt
        // tool, never classify a later delivery failure by its message.
        if (method === 'canvas.setPrompt' && error instanceof Error) {
          if (error.message.startsWith('本项目找不到节点「'))
            throw new CanvasOperationRejected('本项目找不到指定节点，提示词未写入。请核对画布和节点。', 'not_found')
          if (error.message.startsWith('节点 ID「') && error.message.includes('属于多个画布'))
            throw new CanvasOperationRejected('节点 ID 属于多个画布，请先核对场次并指定 targetCanvasId。', 'ambiguous_target')
        }
        throw error
      }
      if (params.canvasAssistantLease) assertCanvasAssistantAction(params, method)
      if (method === 'canvas.setPrompt' && nodeCanvasId && !params.version) {
        const origin = params.expectedCanvasId ?? (await projectGateway.readDoc()).capabilityCanvasId
        if (nodeCanvasId !== origin) throw new CanvasOperationRejected(`节点「${params.nodeId}」属于另一画布（${nodeCanvasId}）。请先读取核对场次和节点标题，再传入 version 或显式 targetCanvasId。`, 'target_out_of_scope')
      }
    }
  } else if (method === 'generate' && params.blockingForVideoNodeId !== undefined) {
    if (typeof params.targetCanvasId !== 'string' || !params.targetCanvasId.trim() ||
      typeof params.blockingForVideoNodeId !== 'string' || !params.blockingForVideoNodeId.trim() ||
      typeof params.nodeId !== 'string' || !params.nodeId.trim() || params.intent !== 'image' || params.kind !== undefined)
      throw new Error('逐镜站位图须指定 targetCanvasId、图片 nodeId、视频 blockingForVideoNodeId 和 intent=image。')
    if (params.targetCanvasId !== params.expectedCanvasId && typeof params.expectedCanvasId === 'string' &&
      (!params.canvasAssistantLease || !canLocateProjectNodes(params))) throw new Error('目标画布与本次绑定的画布不同')
    if (params.params !== undefined) generationModelControls(params.params)
    nodeCanvasId = params.targetCanvasId
  } else if (params.targetCanvasId !== undefined && !shotOperations) {
    if (method !== 'generate' || !params.canvasAssistantLease) throw new Error('此工具不支持指定其他目标画布。')
    if (params.targetCanvasId !== params.expectedCanvasId) throw new Error('普通生成不支持跨画布。请使用本轮画布助手绑定的画布。')
  }
  if (typeof params.expectedCanvasId === 'string' || nodeCanvasId) {
    const boundCanvasId = nodeCanvasId ?? (params.canvasAssistantLease ? String(params.expectedCanvasId) : undefined)
    const expectedCanvasId = nodeCanvasId ?? params.expectedCanvasId
    const category = params.canvasAssistantLease && (method === 'canvas.addNodes' || method === 'generate' && !params.nodeId)
      ? canvasDraftCategory(params) : undefined
    let destination = category?.capture(params)
    const makeGateway = ctx.makeGateway
    ctx = { ...ctx, makeGateway: (projectId) => {
      const gateway = makeGateway(projectId)
      let baseline: Awaited<ReturnType<ProjectGateway['readDoc']>> | undefined
      const assertReadScope = () => {
        if (!params.canvasAssistantLease) return
        assertCanvasAssistantTurn(params)
        if (method === 'generation.task') assertCanvasAssistantAction(params, method)
        if (destination && category !== canvasDraftCategory(params)) throw new Error('任务已更新，请核对目标分类。')
        if (nodeCanvasId && nodeCanvasId !== params.expectedCanvasId && !canLocateProjectNodes(params))
          throw new Error('本轮任务限于发起画布')
      }
      const readDoc: ProjectGateway['readDoc'] = async (_id, options) => {
        assertReadScope()
        const snapshot = options ? await gateway.readDoc(boundCanvasId, options) : await gateway.readDoc(boundCanvasId)
        assertReadScope()
        if (snapshot.capabilityCanvasId !== expectedCanvasId) throw new Error('当前画布已切换，请在目标画布重新发送请求')
        if (method === 'generate' && typeof params.blockingForVideoNodeId === 'string')
          assertShotBlockingDraft(snapshot.nodes, params.nodeId, params.blockingForVideoNodeId)
        baseline = destination ? destination(snapshot) : snapshot
        return baseline
      }
      return { ...gateway, readDoc,
        ...(gateway.markGenerationPending ? { markGenerationPending: async (delivery, message) => {
          await readDoc()
          if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
          if (delivery.canvasId !== expectedCanvasId) throw new Error('生成结果不属于绑定画布')
          await gateway.markGenerationPending!(delivery, message, boundCanvasId)
        } } satisfies Partial<ProjectGateway> : {}),
        ...(gateway.deliverGeneration ? { deliverGeneration: async (delivery) => {
          await readDoc()
          if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
          if (delivery.canvasId !== expectedCanvasId) throw new Error('生成结果不属于绑定画布')
          return gateway.deliverGeneration!(delivery, boundCanvasId)
        } } satisfies Partial<ProjectGateway> : {}),
        ...(params.canvasAssistantLease ? {
          confirmPlan: async () => { await readDoc(); assertCanvasAssistantTurn(params); return true },
          confirmSpend: async (info) => {
            assertAssistantShotSpend(await readDoc(), info)
            return authorizeCanvasAssistantSpend(params, info, boundCanvasId)
          },
        } satisfies Partial<ProjectGateway> : {}),
        apply: async (snapshot, expected, _id, autoPlaceIds, promptNodeId) => {
        const before = expected || baseline || await readDoc()
        // A generation may have charged before delivery. A blocked delivery must
        // not be reported as proof that the whole generation never took place.
        if (method !== 'canvas.edit' && method !== 'canvas.deleteNodes') {
          const conflict = canvasLockConflict(before, snapshot)
          if (conflict) throw new Error(conflict)
        }
        await readDoc()
        reviewChange(before, snapshot)
        await gateway.apply(snapshot, before, boundCanvasId, autoPlaceIds, method === 'canvas.setPrompt' ? promptNodeId : undefined)
        // Subsequent generation receipts address the committed node directly.
        // A later category change must not interrupt an already submitted job.
        destination = undefined
      } }
    } }
  }
  if (shotOperations && nodeCanvasId) {
    const userModel=params.canvasAssistantLease
      ? (phase:ShotModelPhase,request:{vendor?:string;modelKey?:string})=>canvasAssistantShotModel(params,phase,request)
      : ctx.projectBotShots ? selectedAssistantShotModel : undefined
    const result = await writeShotBlocking(ctx.makeGateway(projectIdOf(params)), projectIdOf(params), nodeCanvasId, shotOperations,
      undefined,{requireContinuity:Boolean(userModel),userModel}).catch((error: unknown) => {
        if (method === 'canvas.scene' && error instanceof ShotWriteBlockedError) return error.receipt
        throw error
      })
    if (params.canvasAssistantLease) assertCanvasAssistantTurn(params)
    return result
  }
  switch (method) {
    case BOT_SHOT_METHOD:
      return runBotShotBlocking(projectIdOf(params), params.request, ctx.makeGateway(projectIdOf(params)),
        (action, input) => dispatch(action, input, action === 'generate' ? { ...ctx,
          makeGateway: id => {
            const gateway = ctx.makeGateway(id)
            return {...gateway, confirmSpend: async info => {
              if (info.shotBlocking) {
                assertAssistantShotSpend(await gateway.readDoc(String(input.targetCanvasId)),info)
                selectedAssistantShotModel(info.shotBlocking.mode,info)
              }
              return createRendererGateway(id).confirmSpend(info)
            }}
          },
        } : {...ctx,projectBotShots:true}))
    case 'ping':
      return { ok: true }
    case 'project.list': {
      const projects = listAllProjects()
      return { projects, activeProjectId: projects.find(project => ctx.isProjectOpen?.(project.id))?.id ?? null }
    }
    case 'project.create':
      return createNamedProject(typeof params.name === 'string' ? params.name : undefined)
    case 'models.list':
      return { models: listAvailableModels(), ...(params.canvasAssistantLease ? {shotBlockingModelPreferences:getShotBlockingModelPreferences()} : {}) }
    case 'skills.list':
      // 导演/编剧技能库元数据（渐进披露，不含正文）。供 MCP 脊柱 resources/prompts 列表。
      return { skills: listSkillSummaries() }
    case 'skills.read':
      // 按 name/directoryName 读一个技能正文。找不到 ⇒ null（协议层转 error）。
      return readSkillContent(String(params.name || params.directoryName || ''))
    case 'canvas.read': {
      if (params.context !== undefined) {
        if (params.nodeId !== undefined || params.titleSearch !== undefined) throw new Error('context 请单独查询。')
        const snapshot = await ctx.makeGateway(projectIdOf(params)).readDoc(undefined, { forContext: true })
        return readCanvasContext(snapshot, params, params.canvasAssistantLease ? canvasTurnSelection(params) : undefined)
      }
      if (params.titleSearch !== undefined) {
        const snapshot = await ctx.makeGateway(projectIdOf(params)).readDoc()
        return { ...findCanvasNodes(snapshot, params.titleSearch),
          targetCanvasId: nodeCanvasId ?? snapshot.capabilityCanvasId ?? params.expectedCanvasId,
          ...(snapshot.capabilitySceneName && { canvasName: snapshot.capabilitySceneName }) }
      }
      const result = await readProjectCanvas(ctx.makeGateway(projectIdOf(params)), typeof params.nodeId==='string' ? params.nodeId : undefined,
        typeof params.edgeOffset === 'number' ? params.edgeOffset : 0)
      if (params.nodeId && !result.nodes.some(node => node.id === params.nodeId))
        throw new Error(`画布「${result.canvasName || result.targetCanvasId || '当前画布'}」中找不到节点「${params.nodeId}」，请核对该场次的节点 ID。`)
      const targetCanvasId = nodeCanvasId ?? params.expectedCanvasId
      return typeof targetCanvasId === 'string' ? { ...result, targetCanvasId } : result
    }
    case 'canvas.ask':
      return askCanvasUser(params)
    case VIDEO_ASSET_CATALOG_METHOD: {
      assertCanvasAssistantAction(params, method)
      const projectId = projectIdOf(params)
      const root = projectDirById(projectId)
      if (!root) throw new Error('找不到本次会话绑定的项目')
      const assets = readDramaVideoAssets(root, projectId)
      const result = await runProjectSceneTool(method, { projectId, expectedCanvasId: params.expectedCanvasId, assets,
        scene: params.scene, offset: params.offset, limit: params.limit }, params, ctx.isProjectOpen)
      assertCanvasAssistantTurn(params)
      return result
    }
    case 'canvas.scene':
      assertCanvasAssistantAction(params, method)
      return runProjectSceneTool(method, { projectId: projectIdOf(params), expectedCanvasId: params.expectedCanvasId, request: params.request,
        ...(openingModel && {openingModel}) }, params, ctx.isProjectOpen)
    case 'canvas.deleteSubprojects': {
      assertCanvasAssistantAction(params, method)
      const target = { projectId: projectIdOf(params), expectedCanvasId: params.expectedCanvasId, canvasIds: deleteSubprojectIds.parse(params.canvasIds) }
      const approval = await requestRenderer('canvas.confirm-delete-subprojects', target, 180000)
      assertCanvasAssistantAction(params, method)
      if (!approval) return { cancelled: true }
      return requestRenderer(method, { ...target, approval }, 20000)
    }
    case 'canvas.edit':
      return editProjectCanvas(ctx.makeGateway(projectIdOf(params)), params.operations,
        { appendGroupMembers: true, ...canvasMutationOptions(params, reviewChange) })
    case 'canvas.control':
      if (!canvasControlActions.some(action => action === params.action)) throw new Error('未知画布控制操作')
      if (params.canvasAssistantLease && params.action === 'switch_category') {
        const category = canvasDraftCategory(params)
        const result = await category.switch(params, () => requestRenderer('canvas.control', params, 10000))
        if (category !== canvasDraftCategory(params)) throw new Error('任务已更新，请核对目标分类。')
        return result
      }
      return requestRenderer('canvas.control', params, 10000)
    case 'canvas.manageScenes': {
      const projectId = projectIdOf(params)
      if (!ctx.isProjectOpen?.(projectId) || !projectId) throw new Error('请先在 Dopi 打开目标项目。')
      const request = liveSceneRequest.parse(params.request)
      return requestRenderer(method, { projectId, request }, request.action === 'delete' ? 180000 : 20000)
    }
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
      return connectProjectNodes(ctx.makeGateway(projectIdOf(params)), Array.isArray(params.connections) ? (params.connections as never[]) : [],
        params.canvasAssistantLease || isRendererAvailable() ? checkProjectConnections : undefined)
    case 'canvas.setPrompt': {
      if (params.version !== undefined && typeof params.version !== 'string') throw new Error('version 必须是读取正文时返回的版本')
      const result = await setProjectNodePrompt(
        ctx.makeGateway(projectIdOf(params)),
        String(params.nodeId || ''),
        String(params.prompt || ''),
        typeof params.title === 'string' ? params.title : undefined,
        projectIdOf(params),
        params.version as string | undefined,
      )
      const targetCanvasId = nodeCanvasId ?? params.expectedCanvasId
      return typeof targetCanvasId === 'string' ? { ...result, targetCanvasId } : result
    }
    case 'canvas.deleteNodes':
      return deleteProjectNodes(ctx.makeGateway(projectIdOf(params)), Array.isArray(params.nodeIds) ? (params.nodeIds as string[]) : [],
        true, canvasMutationOptions(params, reviewChange))
    case 'generate': {
      const card = params.canvasAssistantLease ? canvasCardGeneration(params) : undefined
      const gateway = ctx.makeGateway(projectIdOf(params))
      const run = (input: GenerateInput) => generateOnProject(input, gateway, ctx.runTask, ctx.fetchTaskResult)
      const result = card ? await card.generate(params, gateway, run) : await run(params as unknown as GenerateInput)
      return nodeCanvasId ? { ...result, targetCanvasId: nodeCanvasId, blockingForVideoNodeId: params.blockingForVideoNodeId } : result
    }
    case 'generation.status': {
      if (params.canvasAssistantLease) throw new Error('请使用当前画布的生成任务查询。')
      const projectId = projectIdOf(params)
      return localGenerationStatus(projectId, ctx.makeGateway(projectId), params)
    }
    case 'generation.task': {
      if (!params.canvasAssistantLease || params.canvasIntentCheck !== true || typeof params.expectedCanvasId !== 'string')
        throw new Error('请在当前画布助手对话中核对原生成任务。')
      const projectId = projectIdOf(params)
      const { action, taskId, deliveryId, nodeId } = params
      return generationTask({ projectId, canvasId: params.expectedCanvasId,
        gateway: ctx.makeGateway(projectId), fetchTaskResult: ctx.fetchTaskResult }, { action, taskId, deliveryId, nodeId })
    }
    case 'generation.pending': {
      if (params.canvasAssistantLease) throw new Error('请使用当前画布的生成任务查询。')
      const snapshot = await ctx.makeGateway(projectIdOf(params)).readDoc()
      return { deliveries: listPendingGenerationDeliveries(projectIdOf(params), snapshot.capabilityCanvasId || 'legacy') }
    }
    case 'generation.retry':
      if (params.canvasAssistantLease) throw new Error('请使用当前画布的生成任务补交。')
      return deliverSavedGeneration(readGenerationDelivery(projectIdOf(params), String(params.deliveryId || '')), ctx.makeGateway(projectIdOf(params)))
    default:
      throw new RpcError(`未知方法: ${method}`, 404)
  }
}
