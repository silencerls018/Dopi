import { getDesktopBridge } from '../../../desktop/bridge'
import type { NativeCanvasAgent, NativeCanvasApprovalRequest, NativeCanvasResult, NativeCanvasSkill } from '../../../../electron/shared/nativeCanvas'
import type { NativeCanvasSteer } from '../../../../electron/shared/nativeCanvas'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import { isDramaDraftSkillPair } from '../../../../electron/shared/dramaSkill'

export type { NativeCanvasAgent, NativeCanvasSkill }
export type NativeCanvasApproval = NativeCanvasApprovalRequest & { confirm: (approved: boolean) => Promise<void> }
function bridge() {
  const api = getDesktopBridge()?.nativeCanvas
  if (!api) throw new Error('本机智能体需要新版桌面客户端，请重启 Dopi 后重试')
  return api
}
export const listNativeCanvasModels = (agent: NativeCanvasAgent = 'codex', force = false) => bridge().models(agent, force)
export const listNativeCanvasSkills = () => bridge().skills()
export const importNativeCanvasSkill = (kind: 'file' | 'directory') => bridge().importSkill(kind)
export const deleteNativeCanvasSkill = (id: string) => bridge().deleteSkill(id)

/** Subscribe before start so immediate failures/first tokens cannot race the IPC reply. */
export function sendNativeCanvasMessage(input: {
  assetFeedback?: import('../../../../electron/shared/canvasAssetFeedback').AssetFeedbackMode
  assetReference?: string
  projectId: string; canvasId: string; threadId: string; message: string; model: string; skillIds: string[]
  agent?: NativeCanvasAgent
  draftToken?: string
  reasoningEffort?: string
  contextWindow?: number
  selectedNodeIds?: string[]
  attachments?: CanvasAssistantAttachment[]
  onContent?: (delta: string, text: string) => void
  onStatus?: (label: string) => void
  onCanvasActivity?: (activity: CanvasChatActivity) => void
  onApproval?: (approval: NativeCanvasApproval) => void
  onCancelReady?: (cancel: () => void) => void
  onSteerReady?: (steer: NativeCanvasSteer | null) => void
  onAccepted?: () => void
  onStartRejected?: () => void
  onSkillLoaded?: (skillId: string) => void
}): Promise<NativeCanvasResult> {
  if (!Array.isArray(input.skillIds) || input.skillIds.length > 1 && !isDramaDraftSkillPair(input.skillIds, input.threadId, input.draftToken))
    return Promise.reject(new Error('每条消息只能选择一个 Skill'))
  const skillIds = [...input.skillIds]
  const attachments = input.attachments?.map(item => ({ ...item, ...(item.source ? { source: { ...item.source } } : {}) }))
  const api = bridge()
  const requestId = crypto.randomUUID()
  return new Promise((resolve, reject) => {
    let text = '', settled = false, cancelled = false, started = false
    let unsubscribe = () => {}
    const finish = (result: NativeCanvasResult | Error) => {
      if (settled) return
      settled = true
      input.onSteerReady?.(null)
      unsubscribe()
      if (result instanceof Error) reject(result)
      else resolve(result)
    }
    const cancel = () => {
      if (settled) return
      cancelled = true
      // Settle locally even if the runtime is waiting for an IPC/native response.
      finish({ text })
      if (started) void api.cancel(requestId).catch(() => {})
    }
    unsubscribe = api.onEvent(requestId, event => {
      if (settled) return
      if (event.type === 'content-delta') { text += event.delta; input.onContent?.(event.delta, text) }
      else if (event.type === 'runtime-status') input.onStatus?.(event.label)
      else if (event.type === 'steer-availability') input.onSteerReady?.(event.available && api.steer
        ? async (id, message) => { if (settled || cancelled) throw new Error('本轮已结束'); await api.steer(requestId, id, message) } : null)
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
    void api.start({ requestId, projectId: input.projectId, canvasId: input.canvasId, threadId: input.threadId,
      ...(input.assetFeedback && { assetFeedback: input.assetFeedback }),
      ...(input.assetFeedback && input.assetReference && { assetReference: input.assetReference }),
      ...(input.draftToken && { draftToken: input.draftToken }),
      agent: input.agent || 'codex', message: input.message, model: input.model,
      ...(input.reasoningEffort ? { reasoningEffort: input.reasoningEffort } : {}), skillIds, selectedNodeIds: input.selectedNodeIds,
      ...(input.contextWindow !== undefined ? { contextWindow: input.contextWindow } : {}),
      ...(attachments?.length ? { attachments } : {}) }).then(() => {
      started = true
      input.onAccepted?.()
      if (cancelled) void api.cancel(requestId).catch(() => {})
    }, error => {
      if (!cancelled) input.onStartRejected?.()
      finish(error instanceof Error ? error : new Error(String(error)))
    }).catch(error => finish(error instanceof Error ? error : new Error(String(error))))
  })
}
