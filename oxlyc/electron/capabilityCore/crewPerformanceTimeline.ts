import type { Issue, Performance, Shot, Unit } from './crewDeliveryContract'
import { compactPerformance, cueAtShot, type PerformanceWindow } from './crewShotPerformance'
import { withoutQuotedText } from './crewIndependentText'

/** Authored group-local timing. This records intent, not measured word alignment. */
export type PerformanceTiming = {
  eventId: string
  start: number
  end: number
  trigger?: { eventId: string; at: number; cue: string }
  timingBasis?: string
  /** This unit's verbatim portion of a continuous event spanning adjacent units. */
  segmentText?: string
  /** Verbatim portions in the order of the visual shots intersected by this event. */
  shotSegments?: string[]
  /** Speaker or actor for a fragment that starts mid-utterance or mid-action. */
  performer?: string
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const second = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const emptyReference = /^(?:\d+(?:\s*[–—~-]\s*\d+)?\s*(?:秒|s)\s*)?(?:续|承接|延续|接续|继续)?(?:表演|动作|事件)\s*#?\d+[。.]?$/iu

/** Validate untrusted timing fields without interpreting or rewriting creative prose. */
export function validatePerformanceTimeline(value: unknown, path: string): Issue[] {
  const issues: Issue[] = []
  if (!Array.isArray(value)) return [{ path, message: '表演时间线须为数组，逐项写明本组正式事件及起止秒数；确无正式事件的环境组可用空数组' }]
  const seen = new Set<string>()
  value.forEach((row: unknown, index) => {
    const at = `${path}[${index}]`
    if (!record(row)) { issues.push({ path: at, message: '表演时间线条目须为字段对象' }); return }
    if (!nonempty(row.eventId)) issues.push({ path: `${at}.eventId`, message: '须引用非空正式表演事件标识' })
    else {
      if (seen.has(row.eventId)) issues.push({ path: `${at}.eventId`, message: '同一事件在本组时间线只声明一次' })
      seen.add(row.eventId)
    }
    if (!second(row.start) || !second(row.end) || row.end <= row.start) issues.push({ path: at, message: '表演起止须为本组内非负整数秒，结束须晚于开始' })
    if (row.timingBasis !== undefined && !nonempty(row.timingBasis)) issues.push({ path: `${at}.timingBasis`, message: '时间调整依据须为具体非空说明' })
    if (row.segmentText !== undefined && !nonempty(row.segmentText)) issues.push({ path: `${at}.segmentText`, message: '跨节点片段须填写本节点实际执行的连续原文' })
    if (row.performer !== undefined && !nonempty(row.performer)) issues.push({ path: at + '.performer', message: '填写实际说话人或动作主体' })
    if (row.shotSegments !== undefined && (!Array.isArray(row.shotSegments) || !row.shotSegments.length
      || !row.shotSegments.every(part => nonempty(part) && /[\p{L}\p{N}]/u.test(part)))) {
      issues.push({ path: `${at}.shotSegments`, message: '每个逐镜片段须有可读原文；只有标点的延音或停顿可保留整段表演，在切点交代状态' })
    }
    if (row.trigger !== undefined) {
      if (!record(row.trigger)) issues.push({ path: `${at}.trigger`, message: '反应触发须包含来源事件、时刻和准确触发片段' })
      else {
        if (!nonempty(row.trigger.eventId)) issues.push({ path: `${at}.trigger.eventId`, message: '触发须引用正式来源事件' })
        if (!second(row.trigger.at)) issues.push({ path: `${at}.trigger.at`, message: '触发时刻须为本组内非负整数秒' })
        if (!nonempty(row.trigger.cue)) issues.push({ path: `${at}.trigger.cue`, message: '须填写来源事件正文中的准确触发片段' })
      }
    }
  })
  return issues
}

const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }) => Math.max(a.start, b.start) < Math.min(a.end, b.end)
const range = (start: number, end: number) => `${start}s–${end}s`

/** Preserve each event's prose once while projecting its authored time across shots. */
export function composePerformanceTimeline(
  group: Unit, shots: Shot[], events: Performance[], required = false, splitEvents?: ReadonlySet<string>, compact = false,
): { issues: Issue[]; header: string; performanceByShot: Map<string, string>; finalActionsByShot?: Map<string, Set<string>> } {
  const issues: Issue[] = []
  const empty = () => ({ issues, header: '', performanceByShot: new Map<string, string>() })
  if (!record(group)) { issues.push({ path: 'cinematography.groups', message: '生成分组须为字段对象' }); return empty() }
  const path = `cinematography.groups.${String(group.id)}.performanceTimeline`
  if (group.performanceTimeline === undefined) {
    if (required) issues.push({ path, message: '本轮声画覆盖格式要求逐组提交完整表演时间线' })
    else if (Array.isArray(group.shotIds) && Array.isArray(shots) && group.shotIds.some(id => {
      const shot = shots.find(candidate => record(candidate) && candidate.id === id)
      return shot && Array.isArray(shot.eventIds) && shot.eventIds.length === 0
    })) issues.push({ path, message: '无新增事件的镜头须由其所在组的显式时间线覆盖，不能沿用缺少时间线的历史格式' })
    return empty()
  }
  issues.push(...validatePerformanceTimeline(group.performanceTimeline, path))
  if (issues.length) return empty()
  const timing = group.performanceTimeline as PerformanceTiming[]
  if (!Array.isArray(group.shotIds) || !group.shotIds.length || !Array.isArray(shots) || !Array.isArray(events)) {
    issues.push({ path, message: '时间线需要本组有序镜头与正式表演成果' }); return empty()
  }
  const windows: PerformanceWindow[] = []
  let duration = 0
  for (const id of group.shotIds) {
    const shot = shots.find(candidate => record(candidate) && candidate.id === id)
    if (!shot || !second(shot.duration) || shot.duration <= 0 || !Array.isArray(shot.eventIds)) {
      issues.push({ path, message: '本组引用的镜头缺失、事件列表无效或镜头时长不是正整数秒' }); continue
    }
    windows.push({ shot, start: duration, end: duration + shot.duration })
    duration += shot.duration
  }
  if (!Number.isSafeInteger(duration) || new Set(group.shotIds).size !== group.shotIds.length) issues.push({ path, message: '本组镜头不能重复，累计时长须为安全整数' })
  if (issues.length) return empty()
  const ownerIds = windows.flatMap(window => window.shot.eventIds)
  const localEvents = new Set(ownerIds)
  if (localEvents.size !== ownerIds.length) issues.push({ path, message: '事件仍须在镜头 eventIds 中唯一归属一次，时间线不能代替归属校验' })
  for (const row of timing) {
    if (row.segmentText === undefined) continue
    if (!splitEvents?.has(row.eventId)) issues.push({ path, message: '本轮缺少跨节点连续表演的完整交接，不能单独交付片段' })
    else localEvents.add(row.eventId)
  }
  const localIds = [...localEvents]
  const byId = new Map(timing.map(row => [row.eventId, row]))
  const eventById = new Map<string, Performance>()
  const spans = new Map(timing.map(row => [row.eventId, windows.filter(window => overlaps(row, window))]))
  for (const id of localIds) {
    const matches = events.filter(event => record(event) && event.id === id)
    if (matches.length !== 1 || !nonempty(matches[0]?.text)) issues.push({ path, message: '本组引用的正式表演缺失、重复或没有正文，不能推测补写' })
    else {
      const segment = byId.get(id)?.segmentText
      eventById.set(id, segment === undefined ? matches[0] : { ...matches[0], text: segment })
    }
    if (!byId.has(id)) issues.push({ path, message: `本组正式事件 ${id} 缺少时间线条目` })
  }
  timing.forEach((row, index) => {
    const at = `${path}[${index}]`
    const event = eventById.get(row.eventId)
    const covered = spans.get(row.eventId)!
    const pointer = compact && (row.shotSegments ?? [event?.text ?? '']).flatMap(part => part.split(/\r?\n/u)).find(line => emptyReference.test(line.trim()))
    if (pointer && withoutQuotedText(events.find(candidate => candidate.id === row.eventId)?.text ?? '').includes(pointer.trim())) {
      issues.push({ path: at, message: '本镜只有表演编号。请写人物、动作或正在继续的声音' })
    }
    if (row.shotSegments && (!compact || row.shotSegments.length !== covered.length || row.shotSegments.join('') !== event?.text)) {
      issues.push({ path: at + '.shotSegments', message: '当前接戏格式下，每个实际覆盖镜头对应一个片段；片段顺序拼接必须逐字还原本节点表演正文（含标点）' })
    }
    if (covered.some(window => window.shot.worldContinuity?.transition && window.start > row.start)) {
      issues.push({ path: at, message: '同一段连续表演不能越过明确的跳时或换场' })
    }
    if (!localEvents.has(row.eventId)) issues.push({ path: `${at}.eventId`, message: '时间线须引用本组已归属的事件或经过交接的连续表演片段' })
    if (row.end > duration) issues.push({ path: at, message: '表演时间窗超出本生成单元的实际时长' })
    const home = windows.find(window => window.shot.eventIds.includes(row.eventId))
    if (home && !overlaps(row, home)) issues.push({ path: at, message: '事件时间窗须与其归属镜头有实际交集；可在更早镜头中开始' })
    if (row.segmentText === undefined && event && typeof event.estSeconds === 'number' && Number.isFinite(event.estSeconds) && event.estSeconds > 0
      && row.end - row.start < event.estSeconds && !nonempty(row.timingBasis)) {
      issues.push({ path: `${at}.timingBasis`, message: '本次时间窗短于表演估时，须由摄影具体说明调整依据，不静默压缩台词或表演' })
    }
    const trigger = row.trigger
    if (trigger) {
      const source = byId.get(trigger.eventId), sourceEvent = eventById.get(trigger.eventId)
      if (trigger.eventId === row.eventId) issues.push({ path: `${at}.trigger`, message: '反应触发不能引用自身事件' })
      if (!source || !sourceEvent) issues.push({ path: `${at}.trigger.eventId`, message: '触发来源须为本组有完整时间线的正式事件' })
      else {
        if (trigger.at < source.start || trigger.at > source.end) issues.push({ path: `${at}.trigger.at`, message: '触发时刻须落在来源事件的时间窗内' })
        if (!sourceEvent.text.includes(trigger.cue)) issues.push({ path: `${at}.trigger.cue`, message: '触发片段须逐字存在于来源事件正文中' })
        else if (source.shotSegments && !cueAtShot(source, spans.get(source.eventId)!, trigger)) issues.push({
          path: `${at}.trigger.at`, message: '触发时刻须落在来源片段实际演到该信息的镜头内' })
      }
      if (row.start < trigger.at) issues.push({ path: `${at}.start`, message: '反应不能早于所声明的触发时刻' })
    }
  })
  // Each event has at most one trigger: walk iteratively to avoid recursion on untrusted payloads.
  const complete = new Set<string>()
  for (const row of timing) {
    const visiting = new Set<string>()
    let current: string | undefined = row.eventId
    while (current && !complete.has(current)) {
      if (visiting.has(current)) { issues.push({ path, message: '事件触发关系不能形成循环，须有明确的起始来源' }); break }
      visiting.add(current)
      current = byId.get(current)?.trigger?.eventId
    }
    for (const id of visiting) complete.add(id)
  }
  for (const window of windows.filter(window => window.shot.eventIds.length === 0 && window.shot.environmentOnly !== true)) {
    const spans = timing.filter(row => localEvents.has(row.eventId) && overlaps(row, window)).sort((a, b) => a.start - b.start)
    let coveredUntil = window.start
    for (const span of spans) {
      if (span.start > coveredUntil) break
      coveredUntil = Math.max(coveredUntil, span.end)
    }
    if (coveredUntil < window.end) issues.push({ path: `cinematography.shots.${window.shot.id}.eventIds`, message: '无新增事件的镜头须由本组既有表演或连续声音完整覆盖，不能留下未说明的空白时段' })
  }
  if (issues.length) return empty()

  if (compact) return { issues, header: '', ...compactPerformance(windows, timing, eventById, spans, events) }
  const labels = new Map(localIds.map((id, index) => [id, `表演${index + 1}`]))
  const playText = (id: string) => {
    const text = eventById.get(id)!.text
    return byId.get(id)?.segmentText === undefined ? text : `按本段起始动作与对白进度，仅执行本段原文：${text}`
  }
  const cross = new Set(timing.filter(row => windows.filter(window => overlaps(row, window)).length > 1).map(row => row.eventId))
  const triggerText = (row: PerformanceTiming) => row.trigger
    ? `；触发依据：${labels.get(row.trigger.eventId)}在${row.trigger.at}s的已定信息，反应从${row.start}s开始` : ''
  const header = cross.size ? [
    '跨镜表演与连续声音 / Performance Across Shots',
    '以下时间均从本生成单元起点计。每段原文只执行一次，按所标时间贯穿对应镜头；切镜不重说、不重演。逐镜构图与声画关系决定可见部分，画外阶段仍在同一时间线上发生。',
    ...localIds.filter(id => cross.has(id)).map(id => {
      const row = byId.get(id)!
      return `- ${labels.get(id)}（${range(row.start, row.end)}${triggerText(row)}）：${playText(id)}`
    }),
  ].join('\n\n') : ''
  const performanceByShot = new Map<string, string>()
  for (const window of windows) {
    const lines = localIds.flatMap(id => {
      const row = byId.get(id)!
      if (!overlaps(row, window)) return []
      const start = Math.max(row.start, window.start), end = Math.min(row.end, window.end)
      return [cross.has(id)
        ? `- ${range(start, end)}：承接${labels.get(id)}的本时段，按本镜构图与声画关系呈现，不重说或重演。`
        : `- ${labels.get(id)}（${range(start, end)}${triggerText(row)}）：${playText(id)}`]
    })
    if (window.shot.environmentOnly === true) lines.unshift('本镜画面仅呈现环境或物件；正式人物表演如有发生则位于画外，按本镜既有环境事实、构图及声音关系呈现。')
    performanceByShot.set(window.shot.id, lines.join('\n'))
  }
  return { issues, header, performanceByShot }
}
