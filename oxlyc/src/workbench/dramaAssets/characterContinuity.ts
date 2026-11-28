import type { DramaAsset, DramaUsage } from './model'

// Old sheets can repeat a scene's prop on every role row. Only reuse a short
// source action when its subject, verb and registered prop are explicit.
function recordedPropActions(usage: DramaUsage, names: Set<string>, uniqueFirstNames: Set<string>) {
  const actors = [usage.roleName, usage.roleKey].filter(Boolean)
  const first = usage.roleName.trim().split(/\s+/)[0]
  if (uniqueFirstNames.has(first)) actors.push(first)
  const actions: string[] = []
  for (const clause of (usage.quote ?? '').split(/[。！？!?；;，,\n]/u)) {
    const line = clause.trim()
    const actor = actors.find(name => line.startsWith(name))
    if (!actor) continue
    const action = line.slice(actor.length).trim()
    const verb = /^(?:(?:左手|右手|双手|手中|手里|手上|身上|肩上|颈间)\s*)?(?:拿[着起]?|手持|持着?|握[着住]?|拎着?|接过|递出|佩戴|戴着?|背着?|抱着?|掏出|拔出|放下|把|将)\s*了?(?:一[份个只支张枚本件副把根部块封面颗条])?/.exec(action)
    if (verb && [...names].some(name => action.slice(verb[0].length).startsWith(name) && !usage.state.includes(name))) actions.push(action)
  }
  return actions
}

export function continuityLabel(text: string) {
  const label = text.replace(/^有\s*[｜|]\s*/, '').trim()
  return /^(?:无|无变化|无明显变化|同前|同上|未变化)[。.]?$/.test(label) ? '' : label
}

export function characterContinuity(look: DramaAsset, assets: DramaAsset[]) {
  const groups = new Map<string, Map<string, { sceneId: string; fragment: string }>>()
  function add(text: string, sceneId = '', fragment = '') {
    const label = continuityLabel(text)
    if (!label) return
    const locations = groups.get(label) ?? new Map()
    if (sceneId) locations.set(JSON.stringify([sceneId, fragment]), { sceneId, fragment })
    groups.set(label, locations)
  }
  const firstNameOwners = new Map<string, Set<string>>()
  for (const asset of assets) {
    if (asset.category !== 'character') continue
    for (const u of asset.usages) {
      const first = u.roleName.trim().split(/\s+/)[0]
      if (!/^[A-Za-z]+$/.test(first)) continue
      const owners = firstNameOwners.get(first) ?? new Set()
      owners.add(u.roleKey)
      firstNameOwners.set(first, owners)
    }
  }
  const uniqueFirstNames = new Set([...firstNameOwners].filter(([, owners]) => owners.size === 1).map(([name]) => name))
  const rowKey = (u: DramaUsage) => JSON.stringify([u.sceneId, u.fragment, u.roleKey, u.fit, u.state])
  const propsByRow = new Map<string, Set<string>>()
  for (const prop of assets) {
    if (prop.category !== 'prop' || prop.archived) continue
    for (const u of prop.usages) {
      if (!u.roleKey) continue
      const key = rowKey(u)
      const props = propsByRow.get(key) ?? new Set()
      props.add(prop.name)
      if (prop.canonicalName) props.add(prop.canonicalName)
      propsByRow.set(key, props)
    }
  }
  for (const u of look.usages) {
    const props = propsByRow.get(rowKey(u))
    add(u.state, u.sceneId, u.fragment)
    if (props) for (const action of recordedPropActions(u, props, uniqueFirstNames)) add(action, u.sceneId, u.fragment)
  }
  for (const state of look.states) {
    if (!state.scenes.length) add(state.label)
    for (const scene of state.scenes) add(state.label, scene)
  }
  return [...groups].map(([label, locations]) => ({ label, locations: [...locations.values()] }))
}
