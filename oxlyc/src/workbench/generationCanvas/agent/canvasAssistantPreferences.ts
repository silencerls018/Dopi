import React from 'react'
import type { NativeCanvasAgent } from './nativeCanvasClient'
import { isNativeCanvasAgent, NATIVE_CANVAS_AGENTS } from '../../../../electron/shared/nativeCanvas'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../../electron/shared/canvasAssistant'
import { isContextTokens } from '../../../../electron/shared/canvasContextWindow'

export type CanvasAssistantRuntimeMode = 'hermes' | 'native' | 'direct'
export type CanvasAssistantPreferences = {
  mode: CanvasAssistantRuntimeMode; agent: NativeCanvasAgent
  modelsByAgent: Partial<Record<NativeCanvasAgent, string>>
  effortsByAgent: Partial<Record<NativeCanvasAgent, Record<string, string>>>
  contextsByAgent: Partial<Record<NativeCanvasAgent, Record<string, number>>>
  directModel?: import('../../../../electron/catalog/textApiSelectionContract').TextApiRef
  hermesModel?: import('../../../../electron/catalog/textApiSelectionContract').TextApiDefault
}

export const canvasAssistantPreferenceKey = (projectId: string, canvasId: string): string =>
  'oxlyc:canvas-assistant:v1:' + JSON.stringify([projectId, canvasId])

export function normalizeCanvasAssistantPreferences(value: unknown): CanvasAssistantPreferences {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  const savedModels = raw.modelsByAgent && typeof raw.modelsByAgent === 'object' ? raw.modelsByAgent as Record<string, unknown> : {}
  const modelsByAgent: CanvasAssistantPreferences['modelsByAgent'] = {}
  const savedEfforts = raw.effortsByAgent && typeof raw.effortsByAgent === 'object' ? raw.effortsByAgent as Record<string, unknown> : {}
  const effortsByAgent: CanvasAssistantPreferences['effortsByAgent'] = {}
  const savedContexts = raw.contextsByAgent && typeof raw.contextsByAgent === 'object' ? raw.contextsByAgent as Record<string, unknown> : {}
  const contextsByAgent: CanvasAssistantPreferences['contextsByAgent'] = {}
  for (const agent of NATIVE_CANVAS_AGENTS) {
    const contexts = savedContexts[agent]
    if (contexts && typeof contexts === 'object' && !Array.isArray(contexts)) {
      contextsByAgent[agent] = Object.fromEntries(Object.entries(contexts).filter(([model, tokens]) => model.length > 0 && model.length <= 200 && isContextTokens(tokens)))
    }
    if (typeof savedModels[agent] === 'string') modelsByAgent[agent] = savedModels[agent]
    const entries = savedEfforts[agent]
    if (entries && typeof entries === 'object' && !Array.isArray(entries)) {
      const valid = Object.entries(entries).filter(([model, effort]) => model.length > 0 && model.length <= 200
        && typeof effort === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(effort))
      if (valid.length) effortsByAgent[agent] = Object.fromEntries(valid)
    }
  }
  const api = raw.directModel as Record<string, unknown> | undefined
  // The original single-agent preference always belonged to Codex.
  if (!('codex' in modelsByAgent) && typeof raw.model === 'string' && raw.model) modelsByAgent.codex = raw.model
  return {
    mode: raw.mode === 'native' || raw.mode === 'direct' ? raw.mode : 'hermes',
    ...(typeof api?.vendorKey === 'string' && api.vendorKey && typeof api.modelKey === 'string' && api.modelKey
      ? { directModel: { vendorKey: api.vendorKey, modelKey: api.modelKey } } : {}),
    agent: isNativeCanvasAgent(raw.agent) ? raw.agent : 'codex',
    modelsByAgent,
    effortsByAgent,
    contextsByAgent,
    ...(raw.hermesModel && typeof raw.hermesModel === 'object'
      && typeof (raw.hermesModel as Record<string, unknown>).vendorKey === 'string' && typeof (raw.hermesModel as Record<string, unknown>).modelKey === 'string'
      ? { hermesModel: { vendorKey: String((raw.hermesModel as Record<string, unknown>).vendorKey), modelKey: String((raw.hermesModel as Record<string, unknown>).modelKey),
        ...(typeof (raw.hermesModel as Record<string, unknown>).reasoningEffort === 'string' ? { reasoningEffort: String((raw.hermesModel as Record<string, unknown>).reasoningEffort) } : {}) } } : {}),
  }
}

type SkillDraftScope = { key: string }
type SkillDraftSelection = { scope: SkillDraftScope; skillId: string }
/** A Skill belongs only to the unsent message. Never restore the old persisted canvas selection. */
export function useNextMessageSkill(scopeKey: string) {
  const scope = React.useMemo(() => ({ key: scopeKey }), [scopeKey])
  const currentScope = React.useRef(scope)
  currentScope.current = scope
  const [selection, setSelection] = React.useState<SkillDraftSelection>(() => ({ scope, skillId: '' }))
  React.useLayoutEffect(() => { setSelection({ scope, skillId: '' }) }, [scope])
  const selectSkill = React.useCallback((skillId: string) => {
    // Late imports cannot select a Skill in another chat, even after switching back.
    if (currentScope.current !== scope) return false
    setSelection({ scope, skillId })
    return true
  }, [scope])
  const consumeSelection = React.useCallback((snapshot: SkillDraftSelection) => {
    // A late IPC acknowledgement must not clear a newer draft's selection.
    setSelection(current => current === snapshot ? { scope: current.scope, skillId: '' } : current)
  }, [])
  return { selection, skillId: selection.scope === scope ? selection.skillId : '', selectSkill, consumeSelection }
}

// Other surfaces (including the sketchbook) must see the same agent even
// when local storage is full or disabled for this window.
const unsaved = new Map<string, CanvasAssistantPreferences>()
function readPreferences(key: string): CanvasAssistantPreferences {
  const pending = unsaved.get(key)
  if (pending) return pending
  try { return normalizeCanvasAssistantPreferences(JSON.parse(localStorage.getItem(key) || 'null')) }
  catch { return normalizeCanvasAssistantPreferences(null) }
}

export function readCanvasAssistantPreferences(projectId: string, canvasId: string) {
  return readPreferences(canvasAssistantPreferenceKey(projectId, canvasId))
}

/** Before the panel mounts, the active store can still point at the previous canvas or Hermes. */
export function selectedCanvasAssistantRole(projectId: string, canvasId: string) {
  const { mode, agent } = readCanvasAssistantPreferences(projectId, canvasId)
  return mode === 'hermes' ? CANVAS_ASSISTANT_ID : canvasNativeAssistantRoleId(canvasId, mode === 'direct' ? 'dopi' : agent)
}

/** Provider and model preferences belong to this canvas, never to the global account. */
export function useCanvasAssistantPreferences(projectId: string, canvasId: string) {
  const key = canvasAssistantPreferenceKey(projectId, canvasId)
  const [state, setState] = React.useState(() => ({ key, value: readPreferences(key) }))
  const value = state.key === key ? state.value : readPreferences(key)
  React.useEffect(() => { setState(current => current.key === key ? current : { key, value: readPreferences(key) }) }, [key])
  const update = React.useCallback((patch: Partial<CanvasAssistantPreferences>) => {
    setState(current => {
      const next = normalizeCanvasAssistantPreferences({ ...(current.key === key ? current.value : readPreferences(key)), ...patch })
      if (projectId && canvasId) {
        try {
          localStorage.setItem(key, JSON.stringify(next))
          unsaved.delete(key)
        } catch { unsaved.set(key, next) }
      }
      return { key, value: next }
    })
  }, [key, projectId, canvasId])
  return { preferences: value, updatePreferences: update, scopeKey: key }
}
