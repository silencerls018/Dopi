import { createHmac, timingSafeEqual } from 'node:crypto'
import { readToken } from './security'
import { DRAMA_ANALYSIS_METHOD, dramaLibraryLink } from '../shared/dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_METHOD } from '../shared/assetPromptRewriteTool'
import { SCENE_BLOCKING_METHOD } from '../shared/sceneBlockingTool'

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

async function analyzeProjectScript(root: string, projectId: string, params: Record<string, unknown>, fromCanvas: boolean) {
  const { runProjectDramaAnalysis } = await import('../dramaAssets/projectAnalysis')
  if (params.action === 'publish') {
    // The originating turn can be stopped or redirected while the project modules load.
    const { assertCanvasAssistantAction } = await import('./canvasAssistantScope')
    assertCanvasAssistantAction(params, DRAMA_ANALYSIS_METHOD)
  }
  const run = () => runProjectDramaAnalysis(root, projectId, params, fromCanvas)
  if (params.action !== 'start') return run()
  const selectedNode = params.sourceCanvasId !== undefined || params.sourceNodeId !== undefined
  let attachmentId = params.attachmentId
  if (attachmentId !== undefined && (!fromCanvas || selectedNode)) {
    throw new Error('聊天剧本附件只能由当前画布会话单独选作来源。')
  }
  if (!fromCanvas || selectedNode) return run()
  const { listCanvasScriptAttachments } = await import('./canvasAssistantScope')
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
    if (sources.length > 1 || confirmPrior) return { status: 'source_required' as const, sources,
      guide: '请核对本次要拆解的剧本文件。用户明确指定的文件可以直接选择，否则先让用户确认。使用所选文档的本轮 attachmentId 重新 start。' }
    attachmentId = sources[0].attachmentId
  }
  const args = { ...params, attachmentId }
  const { readCanvasAnalysisAttachment } = await import('./canvasAttachmentReader')
  const source = await readCanvasAnalysisAttachment(args)
  const result = await runProjectDramaAnalysis(root, projectId, args, true, source)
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
  const { projectDirById } = await import('../projects/repository')
  const root = projectDirById(projectId)
  if (!root) throw new Error('分析所属项目未找到')
  if (method === ASSET_PROMPT_REWRITE_METHOD) {
    const { runAssetPromptRewrite } = await import('../dramaAssets/assetPromptRewrite')
    const result = await runAssetPromptRewrite(root, projectId, params)
    if (!fromCanvas && params.action === 'read_card' && result.status === 'card_ready')
      return { ...result, guide: '聊天交付时贴出正文。长卡用同一 assetId、version 和下一页 offset 读完。用户需要入库候选时，用同一 assetIds 选区重新 read，随后 submit 到预览。' }
    return result
  }
  if (method === SCENE_BLOCKING_METHOD) {
    const { runBlockingTool } = await import('../sceneBlocking/toolService')
    return runBlockingTool(root, projectId, params)
  }
  const result = await analyzeProjectScript(root, projectId, params, fromCanvas)
  if (params.action === 'reference' || params.action === 'material' || result.status === 'source_required'
    || result.status === 'writing_skill_required') return result
  return { ...result, libraryLink: '[打开全剧资产库](' + dramaLibraryLink(projectId, 'taskId' in result && typeof result.taskId === 'string' ? result.taskId : undefined) + ')' }
}
