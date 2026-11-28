// 助手（创作/画布 agent）用哪个 text 模型的偏好——单一真相源（localStorage）。
// 根因（2026-06-06）：chooseTextModel 盲选第一个 text 模型，撞到不响应的就全卡。让用户指定。
// 存 localStorage（轻、跨面板共享、不重启即失）；runWorkbenchAgent 读它加进 payload，两个面板自动生效。

const KEY = 'oxlyc.assistantModel'
const ROLE_KEY = 'oxlyc.assistantModel.roles.v1'

export type AssistantModelPref = { vendorKey: string; modelKey: string } | null

export function getAssistantModelPref(): AssistantModelPref {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { vendorKey?: unknown; modelKey?: unknown }
    const vendorKey = typeof parsed.vendorKey === 'string' ? parsed.vendorKey : ''
    const modelKey = typeof parsed.modelKey === 'string' ? parsed.modelKey : ''
    return modelKey ? { vendorKey, modelKey } : null
  } catch {
    return null
  }
}

export function setAssistantModelPref(pref: AssistantModelPref): void {
  try {
    if (pref && pref.modelKey) localStorage.setItem(KEY, JSON.stringify(pref))
    else localStorage.removeItem(KEY)
    // 通知同页其它订阅者（picker 在两个面板里）即时刷新。
    window.dispatchEvent(new CustomEvent('oxlyc:assistant-model-changed'))
  } catch {
    /* localStorage 不可用时静默——回退到 chooseTextModel 的「第一个」行为 */
  }
}

export function readRolePrefs(): Record<string, Exclude<AssistantModelPref, null>> {
  try {
    const parsed = JSON.parse(localStorage.getItem(ROLE_KEY) || '{}') as Record<string, unknown>
    const output: Record<string, Exclude<AssistantModelPref, null>> = {}
    for (const [roleId, value] of Object.entries(parsed)) {
      if (!value || typeof value !== 'object') continue
      const record = value as Record<string, unknown>
      const vendorKey = typeof record.vendorKey === 'string' ? record.vendorKey : ''
      const modelKey = typeof record.modelKey === 'string' ? record.modelKey : ''
      if (roleId && modelKey) output[roleId] = { vendorKey, modelKey }
    }
    return output
  } catch {
    return {}
  }
}

/** A role override is optional. Missing/cleared roles inherit the shared model API. */
export function getRoleAssistantModelPref(roleId: string): AssistantModelPref {
  return readRolePrefs()[roleId] || null
}

export function resolveAssistantModelPref(roleId: string): AssistantModelPref {
  return getRoleAssistantModelPref(roleId) || getAssistantModelPref()
}

export function setRoleAssistantModelPref(roleId: string, pref: AssistantModelPref): void {
  if (!roleId) return
  try {
    const next = readRolePrefs()
    if (pref?.modelKey) next[roleId] = pref
    else delete next[roleId]
    if (Object.keys(next).length) localStorage.setItem(ROLE_KEY, JSON.stringify(next))
    else localStorage.removeItem(ROLE_KEY)
    window.dispatchEvent(new CustomEvent('oxlyc:assistant-model-changed', { detail: { roleId } }))
  } catch {
    /* localStorage unavailable: keep the shared API fallback */
  }
}
