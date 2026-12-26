import { ZodError } from 'zod'
import { CanvasOperationRejected, CanvasResourceRejected, readCanvasOperationRejection } from '../shared/canvasOperationRejected'
import { CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { assetPromptRewriteTool } from '../shared/assetPromptRewriteTool'
import { DRAMA_ANALYSIS_TOOL } from '../shared/dramaAnalysisTool'
import { botShotTool } from '../bots/shotBlockingTool'
import type { readCanvas } from './canvasGraph'
import { filterLookup } from './mcpLookup'
import { canvasContextResult } from './canvasContext'
import { isRecord } from './mcpVersions'
import { canvasReadView } from './canvasReadView'
import { isCanvasAttachmentResult } from './canvasAttachmentResult'
import { OXLYC_LIVE_DRAFT_UI_URI, buildOxlycDraftFromGenerate } from './mcpAppWidget'
import type { McpTransport } from './mcpProtocol'

// 哪些工具挂活 widget（tool.name → ui:// 资源）。目前 oxlyc_generate（活生成面板）。
export const TOOL_UI_RESOURCE: Record<string, string> = {
  oxlyc_generate: OXLYC_LIVE_DRAFT_UI_URI,
}

export function canvasRejectionReceipt(error: unknown) {
  let refusal = readCanvasOperationRejection(error)
  if (error instanceof ZodError) {
    const fields = [...new Set(error.issues.map(issue => issue.path.join('.')).filter(Boolean))].slice(0, 8)
    refusal = new CanvasOperationRejected('参数与工具声明不符。请按工具目录核对字段后再调用。' +
      (fields.length ? ' 请检查 ' + fields.join('、') + '。' : ''), 'invalid_arguments')
  }
  if (!refusal) return
  const { reason, reviewed, message } = refusal
  // A stale reference is a recoverable refusal within a live turn. Never retry
  // or substitute the resource here. Only suggest the selection from that lease.
  if (refusal instanceof CanvasResourceRejected) {
    const selected = refusal.selectedSkillId
    return { status: 'blocked', performed: false, reason, message,
      instruction: '停止重试该参数。附件只用本轮清单中的 attachmentId。' + (selected
        ? '本轮所选 Skill 的正文和文件清单见当前消息或下列读取操作。包内文件用同一 name 和 files 中的 resource 读取。'
        : '本轮未选择用户 Skill。如缺少必要的文件，请用户重新附加。'),
      ...(selected && { selectedSkill: { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: selected } } }) }
  }
  return { status: reason === 'awaiting_user' ? 'awaiting_user' : 'blocked', performed: false, reason, message,
    ...(reviewed && { reviewed: { target: reviewed.target, effects: reviewed.effects, nodeIds: reviewed.nodeIds } }) }
}

// tool result 载荷：文本兜底（宿主无 UI 时也看得到，且 content[].text 不变=终端体验零回归）+ 挂 widget 的
// 工具额外带 structuredContent.oxlycDraft（宿主注入 iframe/window.openai 渲活生成面板）+ _meta.ui.resourceUri
// （标准）与 openai/outputTemplate（ChatGPT 别名）。always 附——宿主不支持则忽略这些附加字段（spec 设计），
// 跨 Claude/ChatGPT/参考宿主通用（P4）；不 gate on 客户端声明，否则 ChatGPT 不声明该扩展就拿不到 widget。
export async function buildToolResultPayload(transport: McpTransport, toolName: string, args: Record<string, unknown>, result: unknown,
  recovery = '请在 Dopi 原画布核对任务。'): Promise<Record<string, unknown>> {
  // The host has already delivered the full directory to the originating UI.
  // Keep the follow-up instructions, not a second directory or stale attachment IDs.
  if (transport.canvasTaskAuthorization && (toolName === DRAMA_ANALYSIS_TOOL || toolName === assetPromptRewriteTool.name)
    && result && typeof result === 'object' && 'status' in result && result.status === 'writing_skill_required') {
    const receipt = result as { question?: { writingSkillPicker?: boolean; sourceTitle?: string }; alreadyAsked?: boolean; guide?: string; instruction?: string }
    if (receipt.question?.writingSkillPicker || receipt.alreadyAsked) {
      return { content: [{ type: 'text', text: JSON.stringify({ status: result.status, instruction: receipt.instruction,
        guide: receipt.guide, sourceTitle: receipt.question?.sourceTitle }) }] }
    }
  }
  if (toolName === assetPromptRewriteTool.name && args.action === 'material' && result && typeof result === 'object' && 'data' in result) {
    const image = result as { data?: string; mimeType?: string }
    if (typeof image.data !== 'string' || !image.mimeType?.startsWith('image/')) throw new Error('写词 Skill 参考图无效')
    return { content: [{ type: 'image', data: image.data, mimeType: image.mimeType }] }
  }
  if (toolName === DRAMA_ANALYSIS_TOOL && args.action === 'reference') {
    const image = result as { data?: string; mimeType?: string } | null
    if (!image || typeof image.data !== 'string' || !image.mimeType?.startsWith('image/')) throw new Error('无法读取此任务绑定的参考图')
    return { content: [{ type: 'image', data: image.data, mimeType: image.mimeType }] }
  }
  if (toolName === CANVAS_CHAT_ATTACHMENT_TOOL) {
    if (!transport.canvasAttachments || !isCanvasAttachmentResult(result)) throw new Error('附件读取结果不是可信本地服务返回的内容')
    return { content: result.content, ...(result.isError ? { isError: true } : {}) }
  }
  if (toolName === 'oxlyc_read_canvas') {
    const view = args.context === undefined
      ? canvasReadView(result as ReturnType<typeof readCanvas>, args, { nativeOverview: transport.nativeCanvasOverview })
      : canvasContextResult(result)
    const projected = transport.projectCanvasTools && !transport.allowedMethods ? { projectId: args.projectId, ...view } : view
    return { content: [{ type: 'text', text: JSON.stringify(projected) }], structuredContent: projected }
  }
  result = filterLookup(toolName, args, result)
  const preview = ((toolName==='oxlyc_generate' && args.intent==='image' && args.blockingForVideoNodeId) ||
    (toolName===botShotTool.name && args.action==='generate')) ? await transport.shotPreview?.(args,result) : undefined
  // The assistant resumes by Dopi's delivery id. Vendor task ids and duplicated
  // prompt/reference payloads belong only to the local generation record.
  const scoped = transport.canvasTaskAuthorization && toolName === 'oxlyc_generate'
  // Recovery must stay inside the current catalog. Public connections can
  // check the local receipt, but only a live canvas task can contact a vendor.
  if (toolName === 'oxlyc_generate' && isRecord(result)
    && (result.status === 'delivery_pending' || result.status === 'generation_unknown'
      || (typeof result.instruction === 'string' && result.instruction.includes('oxlyc_generation_task')))) {
    const deliveryId = isRecord(result.delivery) && result.delivery.id
    result = {
      ...result,
      ...(result.taskId === undefined && typeof deliveryId === 'string' && { taskId: deliveryId }),
      instruction: (result.status === 'delivery_pending' ? '已生成，交付待核对。' : '原任务结果待核对。') +
        recovery + '不要重复生成。',
    }
  }
  const receipt = scoped && result && typeof result === 'object' && 'assets' in result && Array.isArray(result.assets)
    ? { ...result, assets: result.assets.map(asset => {
        if (!asset || typeof asset !== 'object') return asset
        const { id, type, url, text, assetId, width, height, model, downloadStatus } = asset
        return { id, type, url, text, assetId, width, height, model, downloadStatus }
      }) }
    : result
  const payload: Record<string, unknown> = { content: [{ type: 'text', text: JSON.stringify(receipt ?? null) }, ...(preview ? [preview] : [])] }
  // Project the same safe object as the text fallback. Do not duplicate media,
  // private drafts or unbounded skill text on the wire.
  if (isRecord(receipt) && (payload.content as Array<{ text: string }>)[0].text.length <= 16_384
      && ![CANVAS_CREATIVE_SKILL_TOOL, DRAMA_ANALYSIS_TOOL, assetPromptRewriteTool.name].includes(toolName)) {
    payload.structuredContent = receipt
  }
  const uiUri = TOOL_UI_RESOURCE[toolName]
  if (toolName === 'oxlyc_generate' && uiUri) {
    const status = isRecord(receipt) ? receipt : {}
    payload.structuredContent = {
      status: status.status, taskId: status.taskId, nodeId: status.nodeId, targetCanvasId: status.targetCanvasId,
      ...(typeof status.instruction === 'string' && { instruction: status.instruction }),
      oxlycDraft: buildOxlycDraftFromGenerate({
        intent: typeof args.intent === 'string' ? args.intent : undefined,
        prompt: typeof args.prompt === 'string' ? args.prompt : undefined,
        projectId: typeof args.projectId === 'string' ? args.projectId : undefined,
        vendor: typeof args.vendor === 'string' ? args.vendor : undefined,
        modelKey: typeof args.modelKey === 'string' ? args.modelKey : undefined,
        result,
      }),
    }
    payload._meta = { ui: { resourceUri: uiUri }, 'openai/outputTemplate': uiUri }
  }
  return payload
}
