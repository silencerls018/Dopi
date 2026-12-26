import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../electron/shared/assetPromptRewriteTool'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import { turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import { canvasWritingFilter, templateWritingAnswer } from '../../../../electron/shared/canvasWritingFilter'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { isCanvasWritingQuestion } from './canvasChatMessages'

type Input = { text: string; canvasId: string; history: readonly WorkbenchAiMessage[]; fresh?: boolean; attachedId?: string; choice?: unknown }

/** A typed template can answer the host's writer picker. Keep it as data, never a new project command. */
export function templateWritingReply({ text, canvasId, history, fresh, attachedId, choice }: Input) {
  if (fresh || attachedId || choice || !text.includes('模板')) return
  const request = history.at(-2), reply = history.at(-1)
  if (request?.role !== 'user' || request.canvasRequest?.canvasId !== canvasId || request.canvasRequest.independent ||
      request.canvasRequest.operationCanvasId || reply?.role !== 'assistant' || reply.status !== 'done' || reply.truncated) return
  const last = reply.canvasActivity?.filter(a => a.question).at(-1)
  if (!last?.question || last.question.answer || last.question.originCanvasId !== canvasId || last.status !== 'done' ||
      (last.toolName !== ASSET_PROMPT_REWRITE_TOOL && last.toolName !== DRAMA_ANALYSIS_TOOL) || !isCanvasWritingQuestion(last)) return
  const command = text.trim().split(/[\r\n:：]/u, 1)[0].replace(/\s+/gu, '')
  if (!/^(?:(?:不用|不要|不必|无需|别)(?:再)?(?:选择?|使用|用)?(?:skill|技能|规则)[,，。]?)?(?:请|就|直接|这次)*(?:改用|用|按|按照)(?:我给的|我提供的|我的?|这个|这份|以下|下面的?|自定义){1,3}模板(?:来|直接|帮我)?写(?:词|提示词)?[吧。！!]?$/iu.test(command)) return
  const purpose = turnPurpose(text)
  if (purpose.cancelled || purpose.chatOnly || purpose.explanation ||
      /仅供参考|只(?:在|发|给)|先不|暂不|取消|独立任务|(?:别|不(?:许|准|要|用|必)?|禁止|无需)(?:你|再|继续|直接|实际|先|帮我|给我|去|\s)*(?:操作|执行|写|改|编辑|更新|动|碰|保存|入库)|do not|don't|never/iu.test(text)) return
  const original = request.content.trim()
  if (turnPurpose(original).readOnly) return
  // The original command already travels in clarification history. Include only a host-recognized
  // batch filter here, so a pasted script or a past action can never become current authorization.
  const batchRequest = last.toolName === ASSET_PROMPT_REWRITE_TOOL && canvasWritingFilter(original) ? original : undefined
  return templateWritingAnswer + JSON.stringify({ batchRequest, reply: text }) + '\n```'
}
