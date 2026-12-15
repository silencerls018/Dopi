import type { WorldState } from './crewWorldContinuity'

const characterFields = [
  ['appearance', '外观'], ['anchor', '参照'], ['position', '实际位置'], ['posture', '姿态'], ['bodyFacing', '身体朝向'],
  ['faceFacing', '脸朝向'], ['gazeTarget', '视线'], ['expression', '表情'], ['actionPhase', '动作进度'], ['contact', '接触'],
] as const
const propFields = [['anchor', '参照'], ['position', '实际位置'], ['state', '状态']] as const
const atmosphereFields = [['lighting', '光照'], ['environment', '环境'], ['sound', '现场声'], ['dialoguePhase', '对白进度']] as const

export type CharacterLookCards = ReadonlyMap<string, ReadonlySet<string>>
export const lookKey = (text: string) => text.trim().replace(/[。.!！]+$/u, '')
export type CutText = { finalActions?: ReadonlySet<string>; lighting: readonly string[]; sound: string }

/** Report only authored physical facts. A cut changes the view independently of these values. */
function entities<T extends { name: string; position?: string }>(current: T[], fields: readonly (readonly [keyof T, string])[], previous?: T[],
  looks?: CharacterLookCards, finalActions?: ReadonlySet<string>, restored?: T[]): string {
  return current.flatMap(item => {
    const before = previous?.find(other => other.name === item.name)
    const initial = restored?.find(other => other.name === item.name)
    const values = fields.flatMap(([key, label]) => {
      if (before && before[key] === item[key]) return []
      if (restored && initial?.[key] !== item[key]) return []
      if (key === 'appearance' && looks?.get(item.name)?.has(lookKey(String(item[key])))) return []
      if ((key === 'actionPhase' || key === 'contact') && finalActions) {
        const fact = lookKey(String(item[key]))
        if (finalActions.has(item.name + fact) || (fact.startsWith(item.name) && finalActions.has(fact))) return []
      }
      // "木桌靠门的一端" already names its anchor. A changed anchor on its own is still significant.
      if (key === 'anchor' && item.position?.startsWith(String(item[key])) && item.position !== before?.position) return []
      return [`${label}：${item[key]}`]
    })
    return values.length ? [`${item.name}（${values.join('，')}）`] : []
  }).join('\n  ')
}

export function renderWorldState(state: WorldState, looks?: CharacterLookCards): string {
  return [
    `- 场景：${state.scene}`,
    `- 固定空间参照：${entities(state.anchors, [['location', '位置']]) || '无'}`,
    `- 人物站位与状态：${entities(state.characters, characterFields, undefined, looks) || '无'}`,
    `- 道具位置与状态：${entities(state.props, propFields) || '无'}`,
    ...atmosphereFields.map(([key, label]) => `- ${label}：${state[key]}`),
  ].join('\n')
}

export function renderWorldChanges(start: WorldState, end: WorldState, printed?: CutText, restored?: WorldState): string {
  const changes = [
    ...(start.scene === end.scene || (restored && restored.scene !== end.scene) ? [] : [`场景：${end.scene}`]),
    entities(end.anchors, [['location', '位置']], start.anchors, undefined, undefined, restored?.anchors),
    entities(end.characters, characterFields, start.characters, undefined, printed?.finalActions, restored?.characters),
    entities(end.props, propFields, start.props, undefined, undefined, restored?.props),
    ...atmosphereFields.filter(([key]) => start[key] !== end[key]
      && (!restored || restored[key] === end[key])
      && !(key === 'sound' && printed?.sound === end.sound)
      && !(key === 'lighting' && printed?.lighting.includes(end.lighting))).map(([key, label]) => `${label}：${end[key]}`),
  ].filter(Boolean)
  return changes.join('\n  ')
}

export function renderClosingChanges(start: WorldState, end: WorldState, lastShotStart?: WorldState): string {
  const changes = renderWorldChanges(start, end)
  const restored = lastShotStart && lastShotStart !== start ? renderWorldChanges(lastShotStart, end, undefined, start) : ''
  const lines = [changes, restored && '镜末恢复：' + restored].filter(Boolean)
  return lines.length ? '- 本段变化：\n' + lines.join('\n') : '- 本段变化：无'
}
