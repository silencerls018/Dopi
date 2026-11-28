import type { CrewPayload, Issue, Performance, Shot, Unit } from './crewDeliveryContract'

type Side = 'A' | 'B' | 'onAxis'
type ScreenDirection = 'left' | 'right' | 'front' | 'back' | 'notVisible'
export type SpatialContinuity = {
  axisId: string
  axisEnds: [string, string]
  sideAnchors: { A: string; B: string }
  allowedSides: Side[]
  /** Authored order: opening, relevant intermediate stages, ending. */
  cameraSides: Side[]
  /** Opening-state eyelines only; subsequent changes belong to formal performance. */
  eyelines: Array<{ character: string; target: string; screenDirection?: ScreenDirection }>
  changeFromPrevious?: {
    kind: 'axisChange' | 'cameraCrossing' | 'blockingChange' | 'newContext'
    basis: string
    eventIds?: string[]
  }
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const key = (value: string): string => value.normalize('NFC').trim()
const sides: readonly string[] = ['A', 'B', 'onAxis']
const directions: readonly string[] = ['left', 'right', 'front', 'back', 'notVisible']
const changes: readonly string[] = ['axisChange', 'cameraCrossing', 'blockingChange', 'newContext']

/** Use explicit group-local timing when available; legacy groups retain ownership timing. */
function spatialTiming(groups: Unit[] | undefined, shots: Shot[]) {
  const windows = new Map<string, { start: number; end: number }>()
  const starts = new Map<string, number>()
  const explicitEvents = new Set<string>()
  let groupStart = 0
  for (const group of Array.isArray(groups) ? groups : []) {
    if (!record(group) || !Array.isArray(group.shotIds)) continue
    const owned = new Set<string>()
    let local = 0
    for (const id of group.shotIds) {
      const shot = shots.find(candidate => record(candidate) && candidate.id === id)
      if (!shot || !Number.isSafeInteger(shot.duration) || shot.duration < 1) continue
      windows.set(shot.id, { start: groupStart + local, end: groupStart + local + shot.duration })
      if (Array.isArray(shot.eventIds)) for (const eventId of shot.eventIds) {
        if (!nonempty(eventId)) continue
        owned.add(eventId)
        if (group.performanceTimeline === undefined) starts.set(eventId, groupStart + local)
      }
      local += shot.duration
    }
    if (group.performanceTimeline !== undefined) {
      for (const id of owned) { explicitEvents.add(id); starts.delete(id) }
      if (Array.isArray(group.performanceTimeline)) for (const row of group.performanceTimeline) {
        if (!record(row) || !nonempty(row.eventId) || !owned.has(row.eventId)) continue
        if (typeof row.start === 'number' && Number.isSafeInteger(row.start) && row.start >= 0
          && typeof row.end === 'number' && Number.isSafeInteger(row.end) && row.end > row.start && row.end <= local) {
          starts.set(row.eventId, groupStart + row.start)
        }
      }
    }
    groupStart += local
  }
  return { windows, starts, explicitEvents }
}

/** Validate declared structure, not physical geometry or the truth of authored prose. */
export function validateSpatialContinuity(value: unknown, path: string): Issue[] {
  const issues: Issue[] = []
  const fail = (at: string, message: string) => issues.push({ path: `${path}${at}`, message })
  if (!record(value)) return [{ path, message: '空间衔接须为字段对象；这里只核对作者声明，不验证实际空间几何' }]
  if (!nonempty(value.axisId)) fail('.axisId', '填写本语境内稳定的关系轴标识')
  if (!Array.isArray(value.axisEnds) || value.axisEnds.length !== 2 || value.axisEnds.some(end => !nonempty(end))) {
    fail('.axisEnds', '关系轴须有两个明确的不同端点')
  } else if (key(value.axisEnds[0]) === key(value.axisEnds[1])) fail('.axisEnds', '关系轴两端不能是同一对象')
  if (!record(value.sideAnchors) || !nonempty(value.sideAnchors.A) || !nonempty(value.sideAnchors.B)) {
    fail('.sideAnchors', '分别用既定场景锚点说明关系轴两侧 A、B')
  } else if (key(value.sideAnchors.A) === key(value.sideAnchors.B)) fail('.sideAnchors', '关系轴两侧不能使用相同的锚点描述')
  for (const name of ['allowedSides', 'cameraSides'] as const) {
    const values = value[name]
    if (!Array.isArray(values) || !values.length || values.some(side => typeof side !== 'string' || !sides.includes(side))) {
      fail(`.${name}`, '须为非空侧别数组，使用 A、B 或 onAxis')
    } else if (name === 'allowedSides' && new Set(values).size !== values.length) fail('.allowedSides', '允许观察侧不能重复')
  }
  if (Array.isArray(value.allowedSides) && Array.isArray(value.cameraSides)) {
    const allowed = value.allowedSides
    value.cameraSides.forEach((side, index) => {
      if (typeof side === 'string' && sides.includes(side) && !allowed.includes(side)) {
        fail(`.cameraSides[${index}]`, '声明的实际机位侧不在本镜允许观察侧内；核对拍法或有依据的轴线过渡')
      }
    })
  }
  if (!Array.isArray(value.eyelines)) fail('.eyelines', '填写起幅人物视线数组；没有适用人物时可为空数组')
  else {
    const seen = new Map<string, { target: string; direction: unknown }>()
    value.eyelines.forEach((row, index) => {
      const at = `.eyelines[${index}]`
      if (!record(row)) { fail(at, '起幅视线须为人物与目标对象'); return }
      if (!nonempty(row.character)) fail(`${at}.character`, '填写实际人物姓名')
      if (!nonempty(row.target)) fail(`${at}.target`, '填写本镜起幅时刻的实际视线目标')
      if (row.screenDirection !== undefined && (typeof row.screenDirection !== 'string' || !directions.includes(row.screenDirection))) fail(`${at}.screenDirection`, '画面方向须为 left、right、front、back 或 notVisible')
      if (nonempty(row.character) && nonempty(row.target)) {
        const previous = seen.get(key(row.character))
        if (previous && (previous.target !== key(row.target) || previous.direction !== row.screenDirection)) fail(at, '同一人物的起幅视线不能同时指向不同目标或画面方向；动态变化由正式表演承载')
        seen.set(key(row.character), { target: key(row.target), direction: row.screenDirection })
      }
    })
  }
  if (value.changeFromPrevious !== undefined) {
    const change = value.changeFromPrevious
    if (!record(change)) fail('.changeFromPrevious', '空间变化依据须为字段对象')
    else {
      if (typeof change.kind !== 'string' || !changes.includes(change.kind)) fail('.changeFromPrevious.kind', '变化类型须为 axisChange、cameraCrossing、blockingChange 或 newContext')
      if (!nonempty(change.basis)) fail('.changeFromPrevious.basis', '说明既有调度或镜头过渡怎样支持本次空间变化')
      if (change.eventIds !== undefined && (!Array.isArray(change.eventIds) || change.eventIds.some(id => !nonempty(id)) || new Set(change.eventIds).size !== change.eventIds.length)) fail('.changeFromPrevious.eventIds', '表演依据引用须为不重复的正式事件标识数组')
    }
  }
  return issues
}

/** Check chronological, same-context declarations across the whole shot list, including group boundaries. */
export function validateCrewSpatialContinuity(director: CrewPayload | undefined, shots: Shot[], events: Performance[], required = false, groups?: Unit[]): Issue[] {
  const issues: Issue[] = []
  if (!Array.isArray(shots)) return [{ path: 'cinematography.shots', message: '摄影镜头须为数组' }]
  const contexts = new Set(Array.isArray(director?.contexts) ? director.contexts.filter(record).map(row => row.id).filter(nonempty) : [])
  const parents = new Map<string, string>()
  for (const brief of Array.isArray(director?.shotBriefs) ? director.shotBriefs : []) {
    if (record(brief) && nonempty(brief.id) && nonempty(brief.contextId) && contexts.has(brief.contextId)) parents.set(brief.id, brief.contextId)
  }
  const formalEvents = new Map<string, Performance>()
  for (const event of Array.isArray(events) ? events : []) if (record(event) && nonempty(event.id) && nonempty(event.parentShotId)) formalEvents.set(event.id, event)
  const timing = spatialTiming(groups, shots)
  const presented = new Set<string>()
  const axes = new Map<string, string>()
  let previous: { contextId: string; value: SpatialContinuity } | undefined
  let previousContext: string | undefined
  shots.forEach((shot, index) => {
    if (!record(shot)) { issues.push({ path: `cinematography.shots[${index}]`, message: '摄影镜头须为字段对象' }); previous = undefined; previousContext = undefined; return }
    const path = `cinematography.shots.${nonempty(shot.id) ? shot.id : index}.spatialContinuity`
    const contextId = nonempty(shot.parentShotId) ? parents.get(shot.parentShotId) : undefined
    if (Array.isArray(shot.eventIds)) for (const id of shot.eventIds) {
      if (nonempty(id) && formalEvents.get(id)?.parentShotId === shot.parentShotId) presented.add(id)
    }
    const raw: unknown = shot.spatialContinuity
    const sameContext = !!contextId && contextId === previousContext
    previousContext = contextId
    if (raw === undefined) {
      if (required && shot.environmentOnly !== true) issues.push({ path, message: '本次新摄影交付需填写逐镜空间衔接；明确纯环境镜无需虚构人物关系轴，历史未填写稿件仍可读取' })
      // An environment insert does not reset an established relationship axis.
      if (shot.environmentOnly !== true || previous?.contextId !== contextId) previous = undefined
      return
    }
    const structural = validateSpatialContinuity(raw, path)
    issues.push(...structural)
    if (structural.length) { previous = undefined; return }
    const value = raw as SpatialContinuity
    const change = value.changeFromPrevious
    if (!contextId) {
      issues.push({ path, message: '缺少本镜所属的有效导演语境，无法核对空间衔接引用' })
      previous = undefined
      return
    }
    const axisKey = JSON.stringify([contextId, key(value.axisId)])
    const axisDescription = JSON.stringify([...value.axisEnds.map(key), key(value.sideAnchors.A), key(value.sideAnchors.B)])
    const existing = axes.get(axisKey)
    if (existing !== undefined && existing !== axisDescription) issues.push({ path: `${path}.axisId`, message: '同一语境的同一关系轴标识须保持相同的有序端点与两侧锚点；真实换轴请明确过渡' })
    else axes.set(axisKey, axisDescription)
    if (sameContext && change?.kind === 'newContext') issues.push({ path: `${path}.changeFromPrevious.kind`, message: '相邻镜仍属同一导演语境，不能用 newContext 代替换轴或换侧依据' })
    // A single authored transition can combine reframing, crossing and blocking.
    // Its label does not prove or disprove the geometry described in its basis.
    const hasTransition = !!change && change.kind !== 'newContext'
    const pathChanges = value.cameraSides.some((side, i) => i > 0 && side !== value.cameraSides[i - 1])
    if (pathChanges && !hasTransition) issues.push({ path: `${path}.changeFromPrevious`, message: '本镜机位路径声明了换侧，须说明实际过渡依据，不能仅以进入新语境解释镜内换侧' })
    let adjacentChanges = false
    if (previous?.contextId === contextId) {
      const axisChanges = key(previous.value.axisId) !== key(value.axisId)
      if (axisChanges && !hasTransition) issues.push({ path: `${path}.changeFromPrevious`, message: '相邻镜在同一语境换用了关系轴，须说明既有调度或镜头过渡的依据' })
      const lastSide = previous.value.cameraSides[previous.value.cameraSides.length - 1]
      adjacentChanges = axisChanges || lastSide !== value.cameraSides[0]
      if (!axisChanges && lastSide !== value.cameraSides[0] && !hasTransition) issues.push({ path: `${path}.changeFromPrevious`, message: '同一关系轴的相邻镜从不同侧观察，须说明既有调度或镜头过渡的依据' })
    }
    for (const id of change?.eventIds ?? []) {
      const event = formalEvents.get(id)
      const window = timing.windows.get(shot.id)
      const start = timing.starts.get(id)
      // Cut-in changes must already be triggered at the cut. An in-shot-only
      // transition may be triggered later, but before this shot finishes.
      const available = window && start !== undefined
        ? pathChanges && !adjacentChanges ? start < window.end : start <= window.start
        : !timing.explicitEvents.has(id) && presented.has(id)
      if (!event || parents.get(event.parentShotId) !== contextId || !available) issues.push({ path: `${path}.changeFromPrevious.eventIds`, message: `空间变化依据 ${id} 须为同语境且已开始的正式事件：切入变化不晚于本镜起点，镜内变化早于本镜结束；不能用未来事件或名义归属代替实际时间` })
    }
    previous = { contextId, value }
  })
  return issues
}

/** Show authored spatial guidance without internal axis/event identifiers or a claim of geometric verification. */
export function renderSpatialContinuity(value: unknown): string {
  if (value === undefined || validateSpatialContinuity(value, 'spatialContinuity').length) return ''
  const spatial = value as SpatialContinuity
  const side = (name: Side) => name === 'onAxis' ? '关系轴线上' : spatial.sideAnchors[name]
  const screen: Record<ScreenDirection, string> = { left: '朝画面左', right: '朝画面右', front: '朝摄影机方向', back: '朝画面纵深', notVisible: '视线部位不入画' }
  const eyelines = spatial.eyelines.map(row => `${row.character}看向${row.target}${row.screenDirection ? `（${screen[row.screenDirection]}）` : ''}`).join('；')
  return [
    `关系轴：${spatial.axisEnds.join('—')}；两侧锚点：${spatial.sideAnchors.A} / ${spatial.sideAnchors.B}。`,
    `允许观察侧：${spatial.allowedSides.map(side).join('、')}；机位路径：${spatial.cameraSides.map(side).join(' → ')}。`,
    ...(eyelines ? [`起幅视线：${eyelines}。`] : []),
    ...(spatial.changeFromPrevious ? [`空间变化依据：${spatial.changeFromPrevious.basis}`] : []),
  ].join('\n')
}
