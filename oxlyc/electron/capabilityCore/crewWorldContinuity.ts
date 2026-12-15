import { validateIndependentText } from './crewIndependentText'
import type { Issue } from './crewDeliveryContract'

export type CharacterState = {
  name: string; appearance: string; anchor: string; position: string; posture: string; bodyFacing: string
  faceFacing: string; gazeTarget: string; expression: string; actionPhase: string; contact: string
}
export type PropState = { name: string; anchor: string; position: string; state: string }
export type WorldState = {
  scene: string; anchors: {name: string; location: string}[]; characters: CharacterState[]; props: PropState[]
  lighting: string; environment: string; sound: string; dialoguePhase: string
}
export type WorldContinuity = {
  initial?: WorldState
  end: WorldState
  transition?: { kind: 'timeJump' | 'sceneChange'; basis: string }
  movements?: { kind: 'character' | 'prop'; name: string; basis: string }[]
}
export type ResolvedWorld = { start: WorldState; end: WorldState }

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const concrete = (v: unknown): v is string => typeof v === 'string' && !!v.trim()
  && !/^(?:同上|同前|保持(?:不变)?|不变|沿用上镜|unchanged|same)$/iu.test(v.trim())
const characterFields = ['name', 'appearance', 'anchor', 'position', 'posture', 'bodyFacing', 'faceFacing', 'gazeTarget', 'expression', 'actionPhase', 'contact'] as const
const propFields = ['name', 'anchor', 'position', 'state'] as const
const anchorFields = ['name', 'location'] as const
const worldFields = ['scene', 'lighting', 'environment', 'sound', 'dialoguePhase'] as const
// A framing label alone cannot locate something after a reverse angle.
const frameOnly = /^(?:(?:位于|处于|在)?(?:画面|画幅|镜头)(?:的)?(?:正中(?:央)?|中[心央]|[左右上下](?:侧|边|方|半边)?|[内外])(?:[，、 ]?[前中后]景)?|[前中后]景|画外|出画|off[- ]?screen|screen[- ]?(?:left|right|center)|(?:left|right|centre|center) of (?:the )?frame)[。.]?$/iu

function checkState(value: unknown, path: string, issues: Issue[]): value is WorldState {
  if (!record(value)) {
    issues.push({ path, message: '须提交完整现场状态，包含画外的人物、道具与正在进行的表演' })
    return false
  }
  const before = issues.length
  for (const field of worldFields) {
    validateIndependentText(value[field], path + '.' + field, issues, true)
    if (!concrete(value[field])) issues.push({ path: path + '.' + field, message: '写明该时刻实际情况，静默或无对白也应明确' })
  }
  const anchors = new Set<string>()
  for (const [field, required] of [['anchors', anchorFields], ['characters', characterFields], ['props', propFields]] as const) {
    const list = value[field]
    if (!Array.isArray(list)) {
      issues.push({ path: path + '.' + field, message: '填写现场清单，实际无人或无道具时使用空数组' })
      continue
    }
    if (field === 'anchors' && !list.length) issues.push({path: path + '.anchors', message: '至少给出一处可定位人物、道具或空镜的固定地标'})
    const names = new Set<string>()
    for (const [i, row] of list.entries()) {
      const at = path + '.' + field + '[' + i + ']'
      if (!record(row)) { issues.push({ path: at, message: '清单条目须为字段对象' }); continue }
      for (const key of required) {
        validateIndependentText(row[key], at + '.' + key, issues, true)
        if (!concrete(row[key])) issues.push({ path: at + '.' + key, message: '填写该对象的实际状态，单独导出的节点也须能还原' })
        else if ((key === 'position' || key === 'location') && frameOnly.test(String(row[key]).trim())) {
          issues.push({ path: at + '.' + key, message: '根据固定场景参照写实际位置，例如门槛内侧一步。画面左右与出画情况写在本镜构图里' })
        }
      }
      if (typeof row.name !== 'string') continue
      if (field === 'anchors') anchors.add(row.name)
      else if (typeof row.anchor !== 'string' || !anchors.has(row.anchor)) issues.push({path: at + '.anchor', message: '引用该时刻 anchors 中的固定地标名称，位置以现场方位描述'})
      const name = row.name.normalize('NFKC').trim().toLowerCase()
      if (row.name !== row.name.trim() || names.has(name)) issues.push({ path: at + '.name', message: '名称须唯一且无首尾空白，跨镜沿用同一名称' })
      names.add(name)
    }
  }
  return issues.length === before
}

function checkPositions(world: Record<string, unknown>, start: WorldState, end: WorldState, path: string, issues: Issue[]) {
  for (const anchor of start.anchors) {
    if (end.anchors.find(row => row.name === anchor.name)?.location !== anchor.location) issues.push({path: path + '.end.anchors', message: '固定地标“' + anchor.name + '”的位置需保持，运动机位和景别不会移动地标'})
  }
  const movements = new Set<string>()
  if (world.movements !== undefined) {
    if (!Array.isArray(world.movements)) issues.push({path: path + '.movements', message: '位置改变的依据须为数组'})
    else for (const [i, movement] of world.movements.entries()) {
      const at = path + '.movements[' + i + ']'
      if (!record(movement) || (movement.kind !== 'character' && movement.kind !== 'prop') || !concrete(movement.name) || !concrete(movement.basis)) {
        issues.push({path: at, message: '提供移动对象的 kind、name 及实际移动或出现的依据 basis'})
        continue
      }
      const key = JSON.stringify([movement.kind, movement.name])
      const list = movement.kind === 'character' ? end.characters : end.props
      if (!list.some(row => row.name === movement.name) || movements.has(key)) issues.push({path: at, message: '每个移动对象须以本镜落幅清单中的名称说明一次'})
      movements.add(key)
    }
  }
  for (const [field, kind] of [['characters', 'character'], ['props', 'prop']] as const) {
    const ending = new Set(end[field].map(row => row.name))
    const opening = new Map(start[field].map(row => [row.name, row] as const))
    for (const row of start[field]) {
      if (!ending.has(row.name)) issues.push({ path: path + '.end.' + field, message: '缺少“' + row.name + '”的去向；移出画面、离场或被消耗时记录实际位置与状态' })
    }
    for (const row of end[field]) {
      const prior = opening.get(row.name)
      if ((!prior || prior.anchor !== row.anchor || prior.position !== row.position) && !movements.has(JSON.stringify([kind, row.name]))) {
        issues.push({path: path + '.movements', message: '为“' + row.name + '”新出现或位置变化提供实际移动依据；单纯切镜沿用既有现场位置'})
      }
    }
  }
}

/** The ordered shot list owns all boundaries, including those between independent generation groups. */
export function resolveWorldContinuity(shots: readonly unknown[]): { byShot: Map<string, ResolvedWorld>; issues: Issue[] } {
  const issues: Issue[] = [], byShot = new Map<string, ResolvedWorld>()
  let previousEnd: WorldState | undefined
  for (const [index, shot] of shots.entries()) {
    const at = 'payload.shots[' + index + ']'
    const path = at + '.worldContinuity'
    if (!record(shot) || !record(shot.worldContinuity)) {
      issues.push({ path, message: '本轮每镜均需交接现场状态，局部特写和空镜也接续同一现场' })
      previousEnd = undefined
      continue
    }
    const world = shot.worldContinuity
    if (shot.opening !== undefined) issues.push({ path: at + '.opening', message: '本轮起始状态由现场交接生成，请移除独立 opening 并将取景写在构图栏' })
    const hasTransition = world.transition !== undefined
    const validTransition = record(world.transition) && ['timeJump', 'sceneChange'].includes(String(world.transition.kind)) && concrete(world.transition.basis)
    if (hasTransition && (index === 0 || !validTransition)) issues.push({ path: path + '.transition', message: '仅在相邻镜之间有明确剧情跳时或换场时填写 kind 和具体 basis' })
    let start = previousEnd
    if (index === 0 || hasTransition) {
      start = checkState(world.initial, path + '.initial', issues) ? world.initial : undefined
    } else if (world.initial !== undefined) {
      issues.push({ path: path + '.initial', message: '连续镜的起始状态只取上一镜落幅，换机位、景别或生成组不能另写起始状态' })
    }
    const end = checkState(world.end, path + '.end', issues) ? world.end : undefined
    if (start && end) {
      checkPositions(world, start, end, path, issues)
      const spatial = shot.spatialContinuity
      if (record(spatial) && Array.isArray(spatial.eyelines)) {
        for (const [i, eye] of spatial.eyelines.entries()) {
          if (!record(eye)) continue
          const person = start.characters.find(row => row.name === eye.character)
          if (!person || person.gazeTarget !== eye.target) issues.push({ path: at + '.spatialContinuity.eyelines[' + i + ']', message: '起幅视线须沿用现场状态中人物姓名与注视目标；画面方向随本镜机位另定' })
        }
      }
      if (typeof shot.id === 'string') byShot.set(shot.id, { start, end })
    }
    previousEnd = end
  }
  return { byShot, issues }
}
