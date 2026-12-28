import { createHmac, timingSafeEqual } from 'node:crypto'
import { readToken } from './security'
import { DRAMA_ANALYSIS_METHOD, dramaLibraryLink } from '../shared/dramaAnalysisTool'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { ASSET_PROMPT_REWRITE_METHOD } from '../shared/assetPromptRewriteTool'
import { SCENE_BLOCKING_METHOD } from '../shared/sceneBlockingTool'
import { canvasWritingSelection, captureCanvasBreakdown, listCanvasScriptAttachments } from './canvasAssistantScope'
import { canvasBreakdownSource, namedInCommand, sourceRequired } from './canvasBreakdownSource'
import { canvasChoiceAnswer, usesChatScript, type BreakdownSource } from './canvasBreakdownRequest'
import type { AnalysisAttachmentSource } from '../dramaAssets/analysisSource'
import { designPair, followsDesignPair, wantsDesignPair } from '../shared/drama/designSources'

export const DRAMA_BOT_MCP_PATH = '/mcp/project-drama'
export const CANVAS_BOT_MCP_PATH = '/mcp/project-canvas'

/** A BOT profile can submit only to the project that provisioned its server. */
function projectToken(projectId: string, secret: string, audience: string) {
  const payload = Buffer.from(projectId).toString('base64url')
  const signature = createHmac('sha256', secret).update(audience + ':' + payload).digest('base64url')
  return payload + '.' + signature
}

export const botDramaToken = (projectId: string, secret: string) => projectToken(projectId, secret, 'project-drama')
export const botCanvasToken = (projectId: string, secret: string) => projectToken(projectId, secret, 'project-canvas')
export const verifyBotDramaToken = (token: string, secret = readToken()) => verifyProjectToken(token, secret, 'project-drama')
export const verifyBotCanvasToken = (token: string, secret = readToken()) => verifyProjectToken(token, secret, 'project-canvas')

function verifyProjectToken(token: string, secret: string | null, audience: string): string | null {
  if (!secret || !token || token.length > 1000) return null
  const [payload] = token.split('.')
  const projectId = Buffer.from(payload, 'base64url').toString('utf8')
  if (!projectId || projectId.length > 200) return null
  const expected = Buffer.from(projectToken(projectId, secret, audience))
  const supplied = Buffer.from(token)
  return expected.length === supplied.length && timingSafeEqual(expected, supplied) ? projectId : null
}

type BreakdownTurn = ReturnType<typeof captureCanvasBreakdown>

async function readScript(params: Record<string, unknown>, turn: BreakdownTurn, designId?: string) {
  const reader = await import('./canvasAttachmentReader')
  try {
    return designId ? await reader.readCanvasAnalysisBundle(params, String(params.attachmentId), [designId])
      : await reader.readCanvasAnalysisAttachment(params)
  } catch (error) {
    turn.assertActive()
    if (error instanceof CanvasOperationRejected) throw error
    // No project operation has run. Never expose a local file path to the model.
    const missing = (error as NodeJS.ErrnoException | null)?.code === 'ENOENT'
    if (designId) throw new CanvasOperationRejected('无法同时读取剧本和美术资料。请检查两份附件，尚未开始拆解。', 'analysis_source_missing')
    throw new CanvasOperationRejected(missing ? '项目中已找不到指定的剧本附件。' :
      '无法读取指定剧本的正文，请核对文件格式和文件是否可用。', 'analysis_source_missing')
  }
}

// Repeated uploads have different handles. Compare only authorized, same-name
// candidates, through the normal reader. Never guess by size, title or order.
async function identicalScript(params: Record<string, unknown>, candidates: BreakdownSource[], turn: BreakdownTurn) {
  if (candidates.length < 2 || candidates.length > 4 ||
      candidates.some(item => !item.attachmentId || item.attachmentId === 'chat-script' || item.title !== candidates[0].title)) return
  let first: AnalysisAttachmentSource | undefined
  for (const { attachmentId } of candidates) {
    const current = await readScript({ ...params, attachmentId }, turn)
    if (!current.script?.trim() || first && first.script !== current.script) return
    first ??= current
  }
  return first
}

async function analyzeProjectScript(root: string, projectId: string, params: Record<string, unknown>, turn?: BreakdownTurn): Promise<Record<string, unknown>> {
  const { runProjectDramaAnalysis } = await import('../dramaAssets/projectAnalysis')
  turn?.assertActive()
  const request = turn?.publication.request
  const run = (args = params, source?: AnalysisAttachmentSource) =>
    runProjectDramaAnalysis(root, projectId, args, !!turn, source,
      turn && { assertActive: turn.assertActive, command: request?.scopeCommand ?? request?.command,
        rescanId: turn.publication.rescanId, ...turn.publication.policy })
  if (params.action !== 'start') return run()
  let verified: AnalysisAttachmentSource | undefined
  const command = canvasChoiceAnswer(turn?.command || request?.command || '')
  if (turn && !request?.script && !request?.sourceNodeId && !request?.sources?.some(item => item.sourceNodeId) &&
      (wantsDesignPair(command) || followsDesignPair(command))) {
    const batch = listCanvasScriptAttachments(params, turn.hasAttachments ? 'current' : 'prior')
    const pair = designPair(batch)
    if (pair?.main.attachmentId && pair.design.attachmentId) {
      const primary = /(?:以|用|按)([^，。；\r\n]{1,190})(?:为主|作主稿)/u.exec(command)?.[1]
      if (primary && namedInCommand(primary, batch).includes(pair.design)) return sourceRequired(batch)
      const attachmentId = pair.main.attachmentId
      params = { ...params, attachmentId }
      delete params.sourceCanvasId
      delete params.sourceNodeId
      verified = await readScript(params, turn, pair.design.attachmentId)
      verified.designBrief = [verified.designBrief, command.length <= 1600 && command].filter(Boolean).join('\n')
    }
  }
  if (turn && request) {
    // Old tool schemas may supply a writer or a stale source. Rebuild the
    // choice from the user's message and this turn's readable documents.
    params = { ...params, mode: 'analysis' }
    for (const key of ['promptSkill', 'rules', 'rememberPromptSkill', 'attachmentId', 'sourceCanvasId', 'sourceNodeId'])
      delete params[key]
    if (request.sourceNodeId)
      return run({ ...params, sourceCanvasId: params.expectedCanvasId, sourceNodeId: request.sourceNodeId })
    const uploaded = listCanvasScriptAttachments(params, 'current')
    const prior = listCanvasScriptAttachments(params, 'prior')
    // The preceding document review can be the source of a direct breakdown.
    // Rank that batch before project text without changing its read-only lease.
    // An answer to a source question must still resolve against the original list.
    const useReviewed = turn.direct && !turn.hasAttachments && !uploaded.length && prior.length > 0 &&
      !request.script && !request.sources && usesChatScript(request.command)
    const current = useReviewed ? prior : uploaded
    let selected = verified ? { attachmentId: verified.attachmentId, title: verified.title }
      : canvasBreakdownSource(request, current, useReviewed ? [] : prior)
    if (selected && 'status' in selected) {
      if (request.sources || request.script) return selected
      // Collapsing a group must still satisfy the user's filename/ordinal.
      const single = canvasBreakdownSource(request, current.slice(0, 1), current.length ? [] : selected.sources.slice(0, 1))
      if (!single || 'status' in single) return selected
      verified = await identicalScript(params, selected.sources, turn)
      if (!verified) return selected
      selected = single
    }
    if (selected?.sourceNodeId)
      return run({ ...params, sourceCanvasId: selected.sourceCanvasId, sourceNodeId: selected.sourceNodeId })
    if (selected?.attachmentId === 'chat-script' && request.script)
      return run({ ...params, attachmentId: selected.attachmentId }, {
        attachmentId: selected.attachmentId, attachmentUrl: 'dopi://chat/script', script: request.script,
        title: selected.title, assertActive: turn.assertActive,
      })
    if (selected) params.attachmentId = selected.attachmentId
    else if (/节点/u.test(request.command)) params.sourceCanvasId = params.expectedCanvasId
  }
  const selectedNode = params.sourceCanvasId !== undefined || params.sourceNodeId !== undefined
  let attachmentId = params.attachmentId
  if (attachmentId !== undefined && (!turn || selectedNode)) {
    throw new Error('聊天剧本附件只能由当前画布会话单独选作来源。')
  }
  if (!turn) return run()
  if (selectedNode) {
    const result = await run()
    if (!request || result.status !== 'source_required' || !Array.isArray(result.sources)) return result
    const choices = namedInCommand(request.command, result.sources)
    if (choices.length === 1) return run({ ...params, sourceNodeId: choices[0].sourceNodeId })
    return result
  }
  if (attachmentId === undefined) {
    let sources = listCanvasScriptAttachments(params, 'current')
    let confirmPrior = false
    if (!sources.length) {
      const { AnalysisSourceMissingError } = await import('../dramaAssets/analysisSource')
      try { return await run() } catch (error) {
        if (!(error instanceof AnalysisSourceMissingError)) throw error
        sources = listCanvasScriptAttachments(params, 'prior')
        if (!sources.length) throw error
        const { readDramaDocument } = await import('../dramaAssets/libraryStore')
        const document = readDramaDocument(root, projectId, { readOnly: true }).document
        const existing = document?.skillSource as { script?: unknown } | undefined
        confirmPrior = [document?.importedScript, existing?.script].some(script => typeof script === 'string' && script.trim())
      }
    }
    if (confirmPrior) return sourceRequired(sources)
    if (sources.length > 1) {
      verified = await identicalScript(params, sources, turn)
      if (!verified) return sourceRequired(sources)
    }
    attachmentId = sources[0].attachmentId
  }
  const args = { ...params, attachmentId }
  const source = verified ?? await readScript(args, turn)
  const result = await run(args, source)
  if (result.status === 'writing_skill_required') return { ...result, sourceDocument: { attachmentId, title: source.title },
    guide: result.guide + ' 收到用户选择后，继续拆解这份文件，使用新一轮文档清单中对应的 attachmentId。' }
  return result
}

export async function invokeProjectDrama(projectId: string, method: string, params: Record<string, unknown>, fromCanvas = false) {
  if (![DRAMA_ANALYSIS_METHOD, ASSET_PROMPT_REWRITE_METHOD, SCENE_BLOCKING_METHOD].includes(method) || (params.projectId !== undefined && params.projectId !== projectId)) {
    throw new Error('只能分析当前会话绑定的项目')
  }
  if (method === ASSET_PROMPT_REWRITE_METHOD && params.action === 'update_card' && !fromCanvas)
    throw new Error('项目 BOT 请用 read 和 submit 提交候选，由用户在全剧资产库采纳。')
  if (method === DRAMA_ANALYSIS_METHOD && params.action === 'publish' && !fromCanvas)
    throw new Error('项目 BOT 仅可交稿，请在全剧资产库核对并确认入库。')
  const turn = fromCanvas && method === DRAMA_ANALYSIS_METHOD ? captureCanvasBreakdown(params) : undefined
  const { projectDirById } = await import('../projects/repository')
  const root = projectDirById(projectId)
  if (!root) throw new Error('分析所属项目未找到')
  if (method === ASSET_PROMPT_REWRITE_METHOD) {
    const { runAssetPromptRewrite } = await import('../dramaAssets/assetPromptRewrite')
    const result = await runAssetPromptRewrite(root, projectId, params, fromCanvas ? canvasWritingSelection(params) : undefined)
    if (!fromCanvas && params.action === 'read_card' && result.status === 'card_ready')
      return { ...result, guide: '聊天交付时贴出正文。长卡用同一 assetId、version 和下一页 offset 读完。用户需要入库候选时，用同一 assetIds 选区重新 read，随后 submit 到预览。' }
    return result
  }
  if (method === SCENE_BLOCKING_METHOD) {
    const { runBlockingTool } = await import('../sceneBlocking/toolService')
    return runBlockingTool(root, projectId, params)
  }
  if (params.action === 'missing_images') {
    if (!turn) throw new Error('请在当前项目画布预览缺图清单。')
    turn.assertActive()
    const { missingPreview } = await import('../dramaAssets/missingPreview')
    return { ...missingPreview(root, projectId), guide: '只列当前缺图数量和预览入口。用户核对后在资产库提交，未生成图片。' }
  }
  let result = await analyzeProjectScript(root, projectId, params, turn)
  if (result.status === 'source_required') {
    turn?.assertActive()
    if (turn?.publication.request && Array.isArray(result.sources)) {
      turn.publication.rememberSources(result.sources)
      return sourceRequired(result.sources)
    }
    return result
  }
  if (params.action === 'reference' || params.action === 'material' || result.status === 'writing_skill_required') return result
  if (turn?.publication.delivery(params.action, result)) {
    const { runProjectDramaAnalysis } = await import('../dramaAssets/projectAnalysis')
    turn.assertActive()
    try {
      result = await runProjectDramaAnalysis(root, projectId,
        { action: 'publish', taskId: result.taskId, revision: result.revision }, true, undefined,
        { assertActive: turn.assertActive, ...turn.publication.policy })
      turn.publication.delivered()
    } catch (error) {
      turn.assertActive()
      // The segment has already committed. A publication failure must not
      // cause a second submission, a different script or a new task.
      const reason = error instanceof Error ? error.message : String(error)
      result = { ...result, publicationError: reason, deliveryStatus: '清单已保存，尚未入库。' + reason,
        guide: '保留这份清单，不要重拆或重复交稿。只说明未入库原因并给出资产库入口。' }
    }
  }
  if (turn && result.status === 'published' && turn.publication.policy.missingImages) {
    const { missingPreview } = await import('../dramaAssets/missingPreview')
    result = { ...result, ...missingPreview(root, projectId), guide: '告知实际入库结果、保图和缺图数量，附上 missingPreviewLink。尚未出图。' }
  }
  const taskId = 'taskId' in result && typeof result.taskId === 'string' ? result.taskId : undefined
  return { ...result, libraryLink: '[打开全剧资产库](' + dramaLibraryLink(projectId, result.status === 'published' ? undefined : taskId) + ')' }
}
