import type { CrewPayload } from './crewDeliveryContract'

type Row = Record<string, unknown>
const record = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown): v is string => typeof v === 'string' && !!v.trim()
const nameKey = (name: string) => name.normalize('NFKC').trim().toLowerCase()
const worldFields = ['scene', 'lighting', 'environment', 'sound', 'dialoguePhase']
const fields = {
  characters: ['name', 'appearance', 'anchor', 'position', 'posture', 'bodyFacing', 'faceFacing', 'gazeTarget', 'expression', 'actionPhase', 'contact'],
  props: ['name', 'anchor', 'position', 'state'],
}
const axisFields = ['axisId', 'axisEnds', 'sideAnchors'] as const

function onlyKeys(row: Row, allowed: readonly string[], path: string) {
  for (const key of Object.keys(row)) {
    if (!allowed.includes(key)) throw new Error(`${path}.${key} 不属于本次增量可填写的字段`)
  }
}

function mergeRows(end: Row, field: keyof typeof fields, changes: unknown, path: string) {
  const list = end[field]
  if (!Array.isArray(list) || !Array.isArray(changes)) throw new Error(`${path} 需要起幅清单和按名称填写的增量数组`)
  const byName = new Map<string, Row>()
  for (const entry of list) {
    if (!record(entry) || !text(entry.name) || byName.has(nameKey(entry.name))) throw new Error(`${path} 起幅清单缺少唯一名称`)
    byName.set(nameKey(entry.name), entry)
  }
  const seen = new Set<string>()
  changes.forEach((change, index) => {
    const at = `${path}[${index}]`
    if (!record(change) || !text(change.name) || change.name !== change.name.trim()) throw new Error(`${at}.name 须填写准确名称`)
    const key = nameKey(change.name)
    if (seen.has(key)) throw new Error(`${at}.name 重复，请合并同一对象的变化`)
    seen.add(key)
    const prior = byName.get(key)
    if (prior && prior.name !== change.name) throw new Error(`${at}.name 须逐字沿用起幅名称 ${prior.name}`)
    onlyKeys(change, fields[field], at)
    for (const k of prior ? Object.keys(change) : fields[field]) {
      if (!text(change[k])) throw new Error(`${at}.${k} 须填写实际状态，新出现的对象要交完整字段`)
    }
    if (prior) Object.assign(prior, change)
    else list.push({ ...change })
  })
}

function expandEnd(world: Row, start: unknown, worldPath: string) {
  onlyKeys(world, ['initial', 'transition', 'movements', 'end', 'endDelta'], worldPath)
  const path = worldPath + '.endDelta'
  const delta = world.endDelta
  if ('end' in world) throw new Error(`${path} 和 end 只能填写一个`)
  if (!record(start)) throw new Error(`${path} 缺少本镜起幅，首镜和转场请先填完整 initial`)
  if (!record(delta)) throw new Error(`${path} 须为变化字段对象，无变化可填 {}`)
  if ('anchors' in delta) throw new Error(`${path}.anchors 固定地标由起幅继承，不能在增量内改写`)
  onlyKeys(delta, [...worldFields, 'characters', 'props'], path)
  const end = structuredClone(start)
  for (const [key, value] of Object.entries(delta)) {
    if (key === 'characters' || key === 'props') mergeRows(end, key, value, path + '.' + key)
    else {
      if (!text(value)) throw new Error(`${path}.${key} 须填写实际状态，未改变的字段省略`)
      end[key] = value
    }
  }
  world.end = end
  delete world.endDelta
}

function expandSpatial(spatial: Row, axis: Row | undefined, start: unknown, path: string) {
  if ('sameAxis' in spatial || 'directions' in spatial) {
    onlyKeys(spatial, [...axisFields, 'allowedSides', 'cameraSides', 'eyelines', 'changeFromPrevious', 'sameAxis', 'directions'], path)
  }
  if ('sameAxis' in spatial) {
    if (spatial.sameAxis !== true || !axis) throw new Error(`${path}.sameAxis 只能用 true 沿用同语境、无转场的前一人物轴`)
    for (const field of axisFields) {
      if (field in spatial) throw new Error(`${path}.${field} 不能和 sameAxis 同时指定，换轴请交完整基准`)
    }
    for (const field of axisFields) spatial[field] = structuredClone(axis[field])
    if (!('allowedSides' in spatial)) spatial.allowedSides = structuredClone(axis.allowedSides)
    delete spatial.sameAxis
  }
  if ('directions' in spatial) {
    if ('eyelines' in spatial || !record(spatial.directions)) throw new Error(`${path}.directions 须为姓名到画面方向的对象，与 eyelines 二选一`)
    spatial.eyelines = Object.entries(spatial.directions).map(([character, screenDirection]) => {
      if (!text(screenDirection)) throw new Error(`${path}.directions.${character} 请填写画面方向`)
      return { character, screenDirection }
    })
    delete spatial.directions
  }
  if (!Array.isArray(spatial.eyelines)) return
  for (const [i, eye] of spatial.eyelines.entries()) {
    // Never replace an explicit target. The standard validator must see conflicts.
    if (!record(eye) || 'target' in eye) continue
    onlyKeys(eye, ['character', 'screenDirection'], `${path}.eyelines[${i}]`)
    const matches = record(start) && Array.isArray(start.characters)
      ? start.characters.filter(person => record(person) && person.name === eye.character) : []
    if (matches.length !== 1 || !text(matches[0].gazeTarget)) throw new Error(`${path}.eyelines[${i}] 请核对起幅人物及视线目标`)
    eye.target = matches[0].gazeTarget
  }
}

/** Expand only the author's explicit shorthand. The normal full-state checks still run on submission. */
export function expandCameraDraft(shots: Record<string, unknown>[], director: CrewPayload | undefined): void {
  const contexts = new Map(director?.shotBriefs?.map(brief => [brief.id, brief.contextId]))
  let previousEnd: unknown
  let axis: Row | undefined
  let previousContext: string | undefined
  shots.forEach((shot, index) => {
    const path = `payload.shots[${index}]`
    const context = text(shot.parentShotId) ? contexts.get(shot.parentShotId) : undefined
    const world = record(shot.worldContinuity) ? shot.worldContinuity : undefined
    const reset = index === 0 || world?.transition !== undefined
    const start = reset ? world?.initial : previousEnd
    if (world && 'endDelta' in world) expandEnd(world, start, path + '.worldContinuity')
    previousEnd = world?.end

    if (reset || !context || context !== previousContext) axis = undefined
    previousContext = context
    const spatial = shot.spatialContinuity
    if (record(spatial)) expandSpatial(spatial, axis, start, path + '.spatialContinuity')
    // A cutaway cannot silently establish a different character axis.
    if (shot.environmentOnly !== true) axis = record(spatial) ? spatial : undefined
  })
}
