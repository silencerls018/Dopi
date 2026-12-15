import type { Issue, Performance, Shot, Unit } from './crewDeliveryContract'
import type { PerformanceTiming } from './crewPerformanceTimeline'

type Slice = { row: PerformanceTiming; group: Unit; index: number; duration: number }

/** Each independently generated unit receives only the words/actions it plays.
 * The full formal event still has one author, one owner and one unbroken clock. */
export function checkPerformanceSegments(groups: Unit[], shots: Shot[], events: Performance[]) {
  const byShot = new Map(shots.map(shot => [shot.id, shot]))
  const occurrences = new Map<string, Slice[]>()
  const splitEvents = new Set<string>()
  const issues: Issue[] = []
  groups.forEach((group, index) => {
    const duration = group.shotIds.reduce((total, id) => total + (byShot.get(id)?.duration ?? 0), 0)
    for (const row of group.performanceTimeline ?? []) {
      if (row.segmentText !== undefined) splitEvents.add(row.eventId)
      const slices = occurrences.get(row.eventId) ?? []
      slices.push({ row, group, index, duration })
      occurrences.set(row.eventId, slices)
    }
  })
  for (const id of splitEvents) {
    const slices = occurrences.get(id)!
    const event = events.find(item => item.id === id)
    const fail = (message: string) => issues.push({ path: `cinematography.groups.performanceTimeline.${id}.segmentText`, message })
    if (!event || slices.length < 2 || slices.some(slice => !slice.row.segmentText?.trim())) {
      fail('同一正式事件跨节点时，相邻节点各交一段连续原文，每个节点恰好一段')
      continue
    }
    if (event.continuityGroup) fail('表演指定了不可中断的段落，请在其边界分组')
    if (slices.map(slice => slice.row.segmentText).join('') !== event.text) fail('各节点表演片段按顺序拼合须逐字等于正式表演，保留标点，不能重演、漏词或改词')
    if (!slices[0].group.shotIds.some(shotId => byShot.get(shotId)?.eventIds.includes(id))) fail('跨节点事件的唯一归属镜须在首段所在节点')
    let total = 0
    slices.forEach(({ row, group, index, duration }, i) => {
      if (i > 0 && (index !== slices[i - 1].index + 1 || row.start !== 0)) fail('接续片段须位于紧邻节点，并从节点起点开始')
      if (i < slices.length - 1 && row.end !== duration) fail('尚未结束的表演须持续到本节点末尾')
      if (i > 0 && row.trigger) fail('接续表演沿用首段触发，同一动作或反应不能在新节点再次启动')
      let cut = 0
      for (const shotId of group.shotIds) {
        const shot = byShot.get(shotId)
        if (!shot) continue
        if (shot.worldContinuity?.transition && cut < row.end && (cut > row.start || (i > 0 && cut === 0))) {
          fail('连续表演的进行时段内不能跳时或换场重置')
        }
        cut += shot.duration
      }
      total += row.end - row.start
    })
    if (event.estSeconds && total < event.estSeconds && !slices.some(slice => slice.row.timingBasis?.trim())) fail('跨节点表演总时长短于表演估时，须提供具体调整依据')
  }
  return { splitEvents, issues }
}
