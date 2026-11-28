import { NATIVE_CANVAS_AGENT_NAMES, type NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import type { TextApiDefault } from '../../../electron/catalog/textApiSelectionContract'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'

export type DramaExecutionSelection =
  | { kind: 'native'; agent: NativeCanvasAgent; model?: string; reasoningEffort?: string; contextWindow?: number }
  | { kind: 'hermes'; model?: TextApiDefault }
  | { kind: 'api'; id: string; label: string }

export function canvasExecutionChoice(preferences: CanvasAssistantPreferences): DramaExecutionSelection {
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
