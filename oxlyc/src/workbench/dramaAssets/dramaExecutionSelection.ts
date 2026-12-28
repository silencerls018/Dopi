import { NATIVE_CANVAS_AGENT_NAMES, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import type { TextApiDefault, TextApiRef } from '../../../electron/catalog/textApiSelectionContract'
import { catalogDramaApiId } from '../../../electron/shared/dramaExecution'
import { isLegacyNativeTextVendor } from '../../../electron/shared/legacyNativeTextBridge'
import { getDesktopBridge } from '../../desktop/bridge'
import { directCanvasSelection } from '../generationCanvas/components/useHermesCanvasModel'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'

export type DramaExecutionSelection =
  | { kind: 'native'; agent: NativeCanvasAgent; model?: string; reasoningEffort?: string; contextWindow?: number }
  | { kind: 'hermes'; model?: TextApiDefault }
  | { kind: 'api'; id: string; label: string }

export const directModelMissing = '请在画布助手里选择可用的 Dopi API 模型。'

export function directExecutionChoice(model?: TextApiRef) {
  const configured = model && !isLegacyNativeTextVendor(model.vendorKey) ? model : undefined
  return { kind: 'api' as const, id: configured ? catalogDramaApiId(configured.vendorKey, configured.modelKey) : '',
    label: configured ? 'Dopi API · ' + configured.modelKey : 'Dopi API' }
}

// With no pinned model, the composer uses the account's available direct API. Resolve
// that same default for tasks launched without opening the model picker first.
export async function resolveDirectExecution(preferences: CanvasAssistantPreferences, en = false) {
  const data = await getDesktopBridge()?.roleProfiles?.canvasTextApi?.(preferences.directModel, true)
  const model = data && directCanvasSelection(data, preferences.directModel).effective
  if (!model) throw new Error(en ? 'Choose an available Dopi API model in the canvas assistant.' : directModelMissing)
  return directExecutionChoice(model)
}

export function canvasExecutionChoice(preferences: CanvasAssistantPreferences): DramaExecutionSelection {
  if (preferences.mode === 'direct') return directExecutionChoice(preferences.directModel)
  if (preferences.mode === 'hermes') return { kind: 'hermes', model: preferences.hermesModel }
  const agent = preferences.agent
  const model = preferences.modelsByAgent[agent]
  return { kind: 'native', agent, model,
    reasoningEffort: model ? preferences.effortsByAgent[agent]?.[model] : undefined,
    contextWindow: model ? preferences.contextsByAgent[agent]?.[model] : undefined }
}

export function dramaExecutionLabel(choice?: DramaExecutionSelection | null) {
  if (!choice) return '选择拆解方式'
  if (choice.kind === 'api') return choice.label
  if (choice.kind === 'hermes') return choice.model ? 'Hermes · ' + choice.model.modelKey : 'Hermes'
  return [NATIVE_CANVAS_AGENT_NAMES[choice.agent], choice.model].filter(Boolean).join(' · ')
}
