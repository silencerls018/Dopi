import { flowLabel } from './assetFlowLabels'
import { CANVAS_ASSISTANT_ID } from '../../../electron/shared/canvasAssistant'
import type { CanvasAssistantAttachment } from '../../../electron/shared/canvasAttachments'
import { assistantSessionKey } from '../ai/assistantRoles'
import { runWorkbenchAgent } from '../ai/workbenchAgentRunner'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { sendNativeCanvasMessage } from '../generationCanvas/agent/nativeCanvasClient'
import { canvasExecutionChoice, type DramaExecutionSelection } from './dramaExecutionSelection'
import { NATIVE_CANVAS_AGENT_NAMES } from '../../../electron/shared/nativeCanvas'
import { readWritingSkillFiles } from './writingSkillReader'

export async function requestSkillWorkDraft(input: {
  projectId: string
  canvasId: string
  skillId: string
  writingSkillName?: string
  expectedDoubaoAccount?: string
  boundSkill?: import('../../../electron/shared/dramaSkill').BoundWritingSkill
  prompt: string
  attachments?: CanvasAssistantAttachment[]
  preferences: CanvasAssistantPreferences
  execution?: Exclude<DramaExecutionSelection, {kind: 'api'}>
  draftToken?: string
  sceneReview?: boolean
  threadId?: string
  signal: AbortSignal
  onStatus: (text: string) => void
  onReplyProgress?: (characters: number) => void
}) {
  const { projectId, canvasId, skillId, signal, preferences, onStatus } = input
  signal.throwIfAborted()
  const threadId = input.threadId ?? 'drama-draft-' + crypto.randomUUID()
  const choice = input.execution ?? canvasExecutionChoice(preferences)
  const writer = choice.kind === 'native' ? NATIVE_CANVAS_AGENT_NAMES[choice.agent] : 'Hermes'
  let lastReport = -Infinity
  const onContent = (delta: string, text: string) => {
    const now = performance.now()
    if (!delta || signal.aborted || now - lastReport < 1000) return
    lastReport = now
    if (input.onReplyProgress) input.onReplyProgress(text.length)
    else onStatus(flowLabel('正在接收 {0} 回复（已收到 {1} 个字符）', writer, text.length))
  }
  const hostReadsDraft = !!input.draftToken && !!input.boundSkill && choice.kind === 'hermes'
  const message = input.sceneReview || input.writingSkillName || hostReadsDraft ? input.prompt
    : '需要本段目录中的材料时可返回 readBreakdownResource 请求。材料齐备后将完整工作稿 JSON 放在回复正文中，source_check 的 quote 从原文逐字复制。全剧资产库会校核并保存工作稿。\n' + input.prompt
  let stop: (() => void) | undefined
  const onCancelReady = (cancel: () => void) => {
    stop = cancel
    if (signal.aborted) cancel()
  }
  const abort = () => stop?.()
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (choice.kind === 'native') {
      const { agent, model = '' } = choice
      const result = await sendNativeCanvasMessage({
        projectId,
        canvasId,
        threadId,
        draftToken: input.draftToken,
        message,
        agent,
        model,
        ...(agent === 'doubao' && input.expectedDoubaoAccount && { expectedDoubaoAccount: input.expectedDoubaoAccount }),
        skillIds: input.draftToken ? [skillId, ...(input.boundSkill ? [input.boundSkill.id] : [])]
          : input.boundSkill ? [input.boundSkill.id]
          : input.writingSkillName ? [] : [skillId],
        attachments: input.attachments,
        reasoningEffort: choice.reasoningEffort,
        contextWindow: choice.contextWindow,
        onContent,
        onStatus,
        onCancelReady,
      })
      signal.throwIfAborted()
      return result.text
    }
    if (choice.kind !== 'hermes') throw new Error(flowLabel('请选择拆解智能体'))
    // Breakdown already supplied the files under its draft lease. Standalone asset
    // previews use the same verified reader, without requiring a model tool call.
    const skill = input.draftToken ? undefined : input.boundSkill
    const name = input.writingSkillName || skill?.name
    const send = async (prompt: string, attachments?: CanvasAssistantAttachment[]) => {
      signal.throwIfAborted()
      const result = await runWorkbenchAgent({
        projectId,
        canvasId,
        roleId: CANVAS_ASSISTANT_ID,
        documentContext: 'explicit',
        skillKey: 'workbench.generation.canvas-planner',
        skillName: name || '全场次总表',
        canvasSkillId: input.draftToken ? input.boundSkill?.id ?? skillId : name ? undefined : skillId,
        attachments,
        canvasTextApi: choice.model,
        draftToken: input.draftToken,
        sessionKey: assistantSessionKey({ projectId, area: 'generation', roleId: CANVAS_ASSISTANT_ID, threadId }),
        prompt,
        displayPrompt: input.sceneReview ? '复核本场遗漏资产' : name ? '按 ' + name + ' 编写资产图提示词' : '按全场次总表 Skill 提交工作稿',
        onStatus,
        onContent,
        onCancelReady,
        onToolCall: (event) =>
          void event.confirm({ ok: false, denied: true, message: '本次仅返回工作稿，由资产库提交预览。' }),
      })
      signal.throwIfAborted()
      return result.text
    }
    if (!skill) return await send(message, input.attachments)
    return await readWritingSkillFiles({ projectId, skill, task: message, signal, attachments: input.attachments, send })
  } finally {
    signal.removeEventListener('abort', abort)
  }
}
