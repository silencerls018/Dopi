import React from 'react'
import { DEFAULT_ASSISTANT_ROLE_ID, getAssistantRole, normalizeAvailableRoleId, type AssistantArea, type AssistantRoleId } from './assistantRoles'

const KEY = 'oxlyc.assistantRoles.v1'
const listeners = new Set<() => void>()
let state: Record<AssistantArea, AssistantRoleId> | null = null

function read(): Record<AssistantArea, AssistantRoleId> {
  const fallback = { creation: DEFAULT_ASSISTANT_ROLE_ID, generation: DEFAULT_ASSISTANT_ROLE_ID }
  if (state) {
    // 项目里被删除的角色不可作为当前选中角色：每次读取都实时归一化（导演兜底），
    // 避免“项目 A 选了编剧 → 切到已删编剧的项目 B 仍以编剧身份对话”。
    return {
      creation: normalizeAvailableRoleId(state.creation),
      generation: normalizeAvailableRoleId(state.generation),
    }
  }
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, unknown>
    state = {
      creation: normalizeAvailableRoleId(getAssistantRole(String(parsed.creation || '')).id),
      generation: normalizeAvailableRoleId(getAssistantRole(String(parsed.generation || '')).id),
    }
  } catch {
    state = fallback
  }
  return state
}

export function getAssistantRoleId(area: AssistantArea): AssistantRoleId {
  return read()[area]
}

export function setAssistantRoleId(area: AssistantArea, roleId: AssistantRoleId): void {
  const current = read()
  if (current[area] === roleId) return
  state = { ...current, [area]: roleId }
  try { localStorage.setItem(KEY, JSON.stringify(state)) } catch { /* memory-only fallback */ }
  for (const listener of listeners) listener()
}

export function useAssistantRoleId(area: AssistantArea): AssistantRoleId {
  return React.useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
    () => getAssistantRoleId(area),
    () => DEFAULT_ASSISTANT_ROLE_ID,
  )
}
