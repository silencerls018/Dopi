import { getDesktopBridge } from '../../../desktop/bridge'
import { chatText } from '../../../../electron/shared/canvasChatCopy'
import type { NativeCanvasAgent, NativeCanvasApprovalRequest, NativeCanvasResult, NativeCanvasSkill } from '../../../../electron/shared/nativeCanvas'
import type { NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import { isDramaDraftSkillPair } from '../../../../electron/shared/dramaSkill'
import { dramaContinuationReceiptIds } from '../../../../electron/shared/dramaContinuation'

export type { NativeCanvasAgent, NativeCanvasSkill }
export type NativeCanvasApproval = NativeCanvasApprovalRequest & { confirm: (approved: boolean) => Promise<void> }
function bridge() {
  const api = getDesktopBridge()?.nativeCanvas
  if (!api) throw new Error(chatText('本机智能体需要新版桌面客户端，请重启 Dopi 后重试', 'Local agents require a newer desktop app. Restart Dopi and retry.'))
  return api
}
export const listNativeCanvasModels = (agent: NativeCanvasAgent = 'codex', force = false) => bridge().models(agent, force)
export async function verifyDoubaoCanvasChatAccount(projectId: string, canvasId: string, threadId: string, accountKey: string) {
  return bridge().verifyDoubaoChatAccount?.(projectId, canvasId, threadId, accountKey) ?? false
}
export const listNativeCanvasSkills = () => bridge().skills()
export const importNativeCanvasSkill = (kind: 'file' | 'directory') => bridge().importSkill(kind)
export const deleteNativeCanvasSkill = (id: string) => bridge().deleteSkill(id)
export const renameNativeCanvasSkill = (id: string, displayName: string) => {
  const api = bridge()
  if (!api.renameSkill) throw new Error(chatText('重命名 Skill 需要新版桌面客户端，请更新并重启 DOPI', 'Update and restart Dopi to rename skills.'))
  return api.renameSkill(id, displayName)
}

/** Subscribe before start so immediate failures/first tokens cannot race the IPC reply. */
export function sendNativeCanvasMessage(input: {
  sceneReference?: import('../../../../electron/shared/canvasScriptReference').CanvasScriptReference
  clarification?: import('../../../../electron/shared/canvasChat').CanvasClarificationStep[]
  assetFeedback?: import('../../../../electron/shared/canvasAssetFeedback').AssetFeedbackMode
  assetFeedbackCardId?: string
  promptEdit?: import('../../../../electron/shared/canvasPromptEdit').CanvasPromptEdit
  assetReference?: string
  chatDraft?: string
  projectId: string; canvasId: string; threadId: string; message: string; model: string; skillIds: string[]
  agent?: NativeCanvasAgent
  directApi?: import('../../../../electron/shared/nativeCanvas').NativeCanvasRequest['directApi']
  recoveryDialogue?: import('../../../../electron/shared/canvasDialogue').CanvasDialoguePair[]
  draftToken?: string
  canvasTurnToken?: string
  expectedDoubaoAccount?: string
  reasoningEffort?: string
  contextWindow?: number
  selectedNodeIds?: string[]
  canvasFocus?: import('../../../../electron/shared/canvasFocus').CanvasFocus
  attachments?: CanvasAssistantAttachment[]
  priorDocuments?: CanvasAssistantAttachment[]
  onContent?: (delta: string, text: string) => void
  onStatus?: (label: string) => void
  onCanvasActivity?: (activity: CanvasChatActivity) => void
  onApproval?: (approval: NativeCanvasApproval) => void
  onCancelReady?: (cancel: (waitForRelease?: boolean) => void | Promise<void>) => void
  onSteerReady?: (steer: NativeCanvasSteer | null, mode?: 'interrupt') => void
  onAccepted?: () => void
  onStartRejected?: () => void
  onSkillLoaded?: (skillId: string) => void
}): Promise<NativeCanvasResult> {
  if (!Array.isArray(input.skillIds) || input.skillIds.length > 1 && !isDramaDraftSkillPair(input.skillIds, input.threadId, input.draftToken))
    return Promise.reject(new Error(chatText('每条消息只能选择一个 Skill', 'Choose one skill per message.')))
  const skillIds = [...input.skillIds]
  const attachments = input.attachments?.map(item => ({ ...item, ...(item.source ? { source: { ...item.source } } : {}) }))
  const api = bridge()
  if (input.directApi && !api.directApi) return Promise.reject(new Error(chatText('当前版本不支持 Dopi API 直连，请更新后重试。', 'Update Dopi to use a direct API connection.')))
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    let text = '', settled = false, cancelled = false
    // onCancelReady can immediately cancel before the start handshake exists.
    let starting: ReturnType<typeof api.start> | null = null
    let unsubscribe = () => {}
    const finish = (result: NativeCanvasResult | Error) => {
      if (settled) return
      settled = true
      input.onSteerReady?.(null)
      unsubscribe()
      if (result instanceof Error) reject(result)
      else resolve(result)
    }
    const cancel = (waitForRelease = false) => {
      if (settled) return
      cancelled = true
      // Settle locally even if the runtime is waiting for an IPC/native response.
      finish({ text })
      const stopped = starting?.then(() => waitForRelease ? api.cancel(requestId, true) : api.cancel(requestId), () => {})
      if (waitForRelease) return stopped
      void stopped?.catch(() => {})
    }
    unsubscribe = api.onEvent(requestId, event => {
      if (settled) return
      if (event.type === 'content-delta') { text += event.delta; input.onContent?.(event.delta, text) }
      else if (event.type === 'runtime-status') input.onStatus?.(event.label)
      else if (event.type === 'steer-availability') {
        if (event.available && api.steer) input.onSteerReady?.(async (id, message) => {
          if (settled || cancelled) throw new Error(chatText('本轮已结束', 'This turn has ended.'))
          if (event.mode === 'interrupt') await api.steer(requestId, id, message, 'interrupt')
          else await api.steer(requestId, id, message)
        }, event.mode)
        else input.onSteerReady?.(null)
      }
      else if (event.type === 'canvas-activity') input.onCanvasActivity?.(event.activity)
      else if (event.type === 'skill-loaded') {
        if (skillIds.includes(event.skillId)) input.onSkillLoaded?.(event.skillId)
      }
      else if (event.type === 'approval') {
        const confirm = (approved: boolean) => api.approve(requestId, event.approval.id, !cancelled && approved)
        if (input.onApproval) input.onApproval({ ...event.approval, confirm })
        else void confirm(false).catch(() => {})
      } else if (event.type === 'result') finish(event.result)
      else if (event.type === 'error') finish(new Error(event.message))
    })
    input.onCancelReady?.(cancel)
    if (cancelled) return
    starting = api.start({ requestId, projectId: input.projectId, canvasId: input.canvasId, threadId: input.threadId,
      ...(input.sceneReference && { sceneReference: { ...input.sceneReference } }),
      ...(input.canvasFocus && { canvasFocus: input.canvasFocus }),
      ...(input.clarification?.length && { clarification: input.clarification }),
      ...(input.assetFeedback && { assetFeedback: input.assetFeedback }),
      ...(input.assetFeedbackCardId && { assetFeedbackCardId: input.assetFeedbackCardId }),
      ...(input.promptEdit && { promptEdit: { ...input.promptEdit } }),
      ...(input.chatDraft && { chatDraft: input.chatDraft }),
      ...(input.recoveryDialogue?.length && !input.directApi && { recoveryDialogue: input.recoveryDialogue }),
      ...(input.assetReference && (input.assetFeedback || dramaContinuationReceiptIds(input.message, input.assetReference).length)
        && { assetReference: input.assetReference }),
      ...(input.draftToken && { draftToken: input.draftToken }),
      ...(input.canvasTurnToken && { canvasTurnToken: input.canvasTurnToken }),
      ...(input.expectedDoubaoAccount && { expectedDoubaoAccount: input.expectedDoubaoAccount }),
      ...(input.directApi ? { directApi: input.directApi } : { agent: input.agent || 'codex' }), message: input.message, model: input.model,
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}), skillIds, selectedNodeIds: input.selectedNodeIds,
      ...(input.contextWindow !== undefined ? { contextWindow: input.contextWindow } : {}),
      ...(input.priorDocuments?.length ? { priorDocuments: input.priorDocuments } : {}),
      ...(attachments?.length ? { attachments } : {}) })
    void starting.then(() => {
      input.onAccepted?.()
    }, error => {
      if (!cancelled) input.onStartRejected?.()
      finish(error instanceof Error ? error : new Error(String(error)))
    }).catch(error => finish(error instanceof Error ? error : new Error(String(error))))
  })
}
