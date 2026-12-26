import type { NativeCanvasRequest } from '../../shared/nativeCanvas'
import { isLegacyNativeTextVendor } from '../../shared/legacyNativeTextBridge'
import { isBoundWritingSkillId } from '../../shared/boundWritingSkillId'
import { isDramaDraftThread } from '../../shared/dramaSkill'
import { isAssetFeedbackMode } from '../../shared/canvasAssetFeedback'
import { z } from 'zod'

const identifier = z.string().min(1).max(200).refine(s => s === s.trim() && !/\p{Cc}/u.test(s))
const selection = z.object({
  vendorKey: identifier,
  modelKey: identifier,
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    content: z.string().min(1).max(256_000).refine(s => !s.includes('\0')),
  }).strict()).max(60),
}).strict()

/** Direct conversations have a dedicated identity. Do not accept bridge credentials,
 * client-specific options, privileged draft sessions or tool/system messages. */
export function readDirectApi(value: Record<string, unknown>, threadId: string, skills: string[]): NativeCanvasRequest['directApi'] {
  if (value.directApi === undefined) return
  const api = selection.safeParse(value.directApi)
  if (!api.success || api.data.modelKey !== value.model || isLegacyNativeTextVendor(api.data.vendorKey) ||
      value.agent !== undefined || value.draftToken !== undefined || !value.canvasTurnToken ||
      value.assetFeedback !== undefined && !isAssetFeedbackMode(value.assetFeedback) ||
      isDramaDraftThread(threadId) || skills.some(isBoundWritingSkillId) ||
      value.reasoningEffort !== undefined && value.reasoningEffort !== 'default') {
    throw new Error('直连模型或会话参数无效，请重新选择模型后发送。')
  }
  if (api.data.history.reduce((n, message) => n + message.content.length, 0) > 512_000) {
    throw new Error('直连对话历史过长，请缩短上下文。')
  }
  return api.data
}
