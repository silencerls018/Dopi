import { getDesktopBridge } from '../../../../desktop/bridge'
import { resolveDirectExecution } from '../../../dramaAssets/dramaExecutionSelection'
import type { CanvasAssistantPreferences } from '../../agent/canvasAssistantPreferences'
import { canvasToolReply } from '../../agent/canvasToolReply'
import { listNativeCanvasModels } from '../../agent/nativeCanvasClient'
import { nativeCanvasReasoning } from '../../agent/nativeCanvasReasoning'
import { effectiveHermesCanvasModel } from '../useHermesCanvasModel'
import { petArtBrief } from './petArtBrief'
import type { Drawing } from './petPost'

type Request = {
  projectId: string
  canvasId: string
  page: Drawing
  en: boolean
  preferences: CanvasAssistantPreferences
  signal: AbortSignal
  onProgress: (characters: number) => void
}

// Resolve the same effective choice as the main composer, including an
// account default when the user has never changed the model in this scene.
async function resolveWriter(preferences: CanvasAssistantPreferences, en: boolean) {
  if (preferences.mode === 'direct') return { execution: await resolveDirectExecution(preferences, en) }
  if (preferences.mode === 'hermes') {
    const data = await getDesktopBridge()?.roleProfiles?.canvasTextApi?.(preferences.hermesModel)
    const { choice, ready } = effectiveHermesCanvasModel(data)
    if (!ready || !choice) throw new Error(en ? 'Choose an available Hermes model in the canvas assistant.' : '请先在画布助手里选一个可用的 Hermes 模型。')
    return { execution: { kind: 'hermes' as const, model: choice } }
  }
  const { agent } = preferences
  const status = await listNativeCanvasModels(agent)
  const requested = preferences.modelsByAgent[agent]
  const model = requested ? status.models.find(m => m.id === requested)
    : status.models.find(m => m.isDefault && !m.unavailableReason) ?? status.models.find(m => !m.unavailableReason)
  if (!status.installed || !status.loggedIn || !model || model.unavailableReason) {
    throw new Error(model?.unavailableReason || (!status.loggedIn && status.message) ||
      (en ? 'Connect the agent and choose an available model in the canvas assistant.' : '请在画布助手里连接智能体并选择可用模型。'))
  }
  const reasoningEffort = nativeCanvasReasoning(model, preferences.effortsByAgent[agent]?.[model.id]).value
  const contextWindow = preferences.contextsByAgent[agent]?.[model.id]
  if (agent === 'doubao' && !status.accountKey) throw new Error(en ? 'Reconnect Doubao in the canvas assistant.' : '请先在画布助手里重新连接豆包。')
  return {
    execution: { kind: 'native' as const, agent, model: model.id, reasoningEffort, contextWindow },
    expectedDoubaoAccount: agent === 'doubao' ? status.accountKey : undefined,
  }
}

// A new preview thread per request. No selection, prior messages, files,
// queued tasks or unsent skill from the main composer are passed to it.
export async function writePetArtPrompt({ projectId, canvasId, preferences, page, en, signal, onProgress }: Request) {
  signal.throwIfAborted()
  const writer = await resolveWriter(preferences, en)
  signal.throwIfAborted()
  const { requestWriting } = await import('../../../dramaAssets/promptRewrite')
  signal.throwIfAborted()
  const text = await requestWriting({
    projectId, canvasId, preferences, signal, writingExecution: writer.execution,
    expectedDoubaoAccount: writer.expectedDoubaoAccount, onStatus: () => {}, onReplyProgress: onProgress,
  }, undefined, petArtBrief(page, en), en ? 'Garden mail' : '花圃来信')
  signal.throwIfAborted()
  const reply = canvasToolReply(text || '')
  const prompt = reply.text.trim().replace(/^\x60{3}(?:text|plaintext)?\s*\n([\s\S]*?)\n\x60{3}$/i, '$1').trim()
  if (reply.unfinished || !prompt) throw new Error(en ? 'No complete prompt came back. Try again.' : '没有收到完整的提示词，稍后再试试。')
  return prompt
}
