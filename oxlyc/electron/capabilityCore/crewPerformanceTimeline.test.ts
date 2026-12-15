import { describe, expect, it } from 'vitest'
import type { Performance, Shot, Unit } from './crewDeliveryContract'
import { composePerformanceTimeline, validatePerformanceTimeline, type PerformanceTiming } from './crewPerformanceTimeline'
import { checkPerformanceSegments } from './crewPerformanceSegments'

const speech = '甲平缓地说：“我已经查过所有记录，从离开房间到再次回来，没有人碰过那份文件，所以能解释这件事的人只有你们两个。”'
function fixture() {
  const events: Performance[] = [
    { id: '__speech', parentShotId: 'D1', text: speech, estSeconds: 24 },
    { id: '__listener_a', parentShotId: 'D1', text: '乙听到消息时收紧手指，不开口。', estSeconds: 6 },
    { id: '__listener_b', parentShotId: 'D1', text: '丙移开目光，不开口。', estSeconds: 3 },
  ]
  const shots: Shot[] = ['甲', '乙', '丙', '甲'].map((who, index) => ({
    id: `S${index}`, parentShotId: 'D1', eventIds: index < 3 ? [events[index].id] : [], duration: 6,
    title: `${who}面部`, summary: `${who}的反应`, opening: `${who}坐在原位。`, lens: '长焦', focus: '眼部清晰',
    cameraPosition: '交流轴东侧', framing: '面部特写', foreground: '无', midground: who, background: '墙壁',
    movement: '固定机位', endFraming: `${who}面部`, sound: '甲的声音连续。', lighting: '柔和侧光', lightingChange: '保持',
  }))
  const performanceTimeline: PerformanceTiming[] = [
    { eventId: '__speech', start: 0, end: 24 },
    { eventId: '__listener_a', start: 4, end: 10, trigger: { eventId: '__speech', at: 4, cue: '查过所有记录' } },
    { eventId: '__listener_b', start: 13, end: 16, trigger: { eventId: '__speech', at: 13, cue: '没有人碰过' } },
  ]
  const group: Unit = { id: 'G1', shotIds: shots.map(shot => shot.id), performanceTimeline }
  return { group, shots, events }
}
const render = (f: ReturnType<typeof fixture>) => composePerformanceTimeline(f.group, f.shots, f.events)
const messages = (f: ReturnType<typeof fixture>) => render(f).issues.map(issue => issue.message).join('\n')

describe('authored performance timing across photographic cuts', () => {
  it('rejects skipped, repeated and disconnected slices across independently generated units', () => {
    const { shots, events } = fixture()
    shots[1].eventIds = []
    const event = events[0]
    event.estSeconds = 12
    const cut = event.text.indexOf('没有人')
    const groups: Unit[] = shots.slice(0, 2).map((shot, index) => ({
      id: 'G' + index, shotIds: [shot.id], performanceTimeline: [
        { eventId: event.id, start: 0, end: 6, segmentText: index ? event.text.slice(cut) : event.text.slice(0, cut) },
      ],
    }))
    const issues = () => checkPerformanceSegments(groups, shots, [event]).issues.map(issue => issue.message).join('\n')
    expect(issues()).toBe('')
    const first = groups[0].performanceTimeline![0], second = groups[1].performanceTimeline![0]
    second.segmentText = event.text.slice(cut - 1)
    expect(issues()).toContain('逐字等于')
    second.segmentText = event.text.slice(cut + 1)
    expect(issues()).toContain('逐字等于')
    second.segmentText = event.text.slice(cut)
    first.end = 5
    expect(issues()).toContain('持续到本节点末尾')
    first.end = 6
    second.start = 1
    expect(issues()).toContain('从节点起点开始')
    second.start = 0
    event.estSeconds = 13
    expect(issues()).toContain('短于表演估时')
    first.timingBasis = '按试读时长分为两个六秒片段'
    expect(issues()).toBe('')
    event.continuityGroup = '不能在此停机'
    expect(issues()).toContain('不可中断')
  })
  it('keeps 24-second speech once above four visual shots, with listeners reacting on the same clock', () => {
    const f = fixture(), before = structuredClone(f)
    const built = render(f)
    expect(built.issues).toEqual([])
    expect(built.header).toContain('表演1（0s–24s）')
    expect(built.header).toContain(speech)
    expect(built.header).toContain('表演2（4s–10s；触发依据：表演1在4s')
    expect(built.performanceByShot.get('S0')).toContain('0s–6s：承接表演1')
    expect(built.performanceByShot.get('S1')).toContain('6s–10s：承接表演2')
    expect(built.performanceByShot.get('S2')).toContain('表演3（13s–16s；触发依据：表演1在13s')
    expect(built.performanceByShot.get('S3')).toContain('18s–24s：承接表演1')
    const output = [built.header, ...built.performanceByShot.values()].join('\n')
    for (const event of f.events) {
      expect(output.split(event.text)).toHaveLength(2)
      expect(output).not.toContain(event.id)
    }
    // A trigger cue is not repeated as a second line of speech.
    expect(output.split('查过所有记录')).toHaveLength(2)
    expect(f).toEqual(before)
  })

  it('does not require a reaction to begin only when the camera cuts to its owner shot', () => {
    const f = fixture()
    expect(f.group.performanceTimeline![1].start).toBe(4)
    expect(f.shots[0].duration).toBe(6)
    expect(render(f).issues).toEqual([])
  })

  it('keeps unsliced prose once on its full clock and gives concrete local information at later cuts', () => {
    const { group, shots, events } = fixture()
    group.performanceTimeline!.reverse()
    const built = composePerformanceTimeline(group, shots, events, true, undefined, true)
    expect(built.issues).toEqual([])
    expect(built.header).toBe('')
    expect(built.performanceByShot.get('S0')).toContain('跨镜 0–24秒　' + events[0].text)
    expect(built.performanceByShot.get('S1')).toBe('12秒切点　乙的反应')
    expect(built.performanceByShot.get('S2')).toContain('13–16秒　（回应13秒处的对白）' + events[2].text)
    const text = [...built.performanceByShot.values()].join('\n')
    for (const event of events) expect(text.split(event.text)).toHaveLength(2)
    expect(text).not.toMatch(/续表演|表演\d+|__speech/u)
  })

  it('plays simultaneous performances on their individual shot clocks without moving later action into an earlier shot', () => {
    const { group, shots, events } = fixture()
    const rows = group.performanceTimeline!
    rows[0].shotSegments = ['甲平缓地说：“我已经查过所有记录，', '从离开房间到再次回来，', '没有人碰过那份文件，', '所以能解释这件事的人只有你们两个。”']
    rows[1].shotSegments = ['乙听到消息时', '收紧手指，不开口。']
    rows[0].performer = '甲'
    rows[1].performer = '乙'
    const render = () => composePerformanceTimeline(group, shots, events, true, undefined, true)
    const built = render()
    expect(built.issues).toEqual([])
    expect(built.performanceByShot.get('S1')).toBe('6–12秒　甲：从离开房间到再次回来，\n6–10秒　乙：收紧手指，不开口。')
    expect(built.performanceByShot.get('S0')).not.toMatch(/收紧手指|没有人碰过/u)
    rows[2].trigger!.at = 4
    expect(render().issues.some(issue => issue.path.endsWith('.trigger.at'))).toBe(true)
    rows[2].trigger!.at = 13
    rows[0].shotSegments.pop()
    expect(render().issues.some(issue => issue.path.endsWith('.shotSegments'))).toBe(true)
    rows[0].shotSegments.push('改写对白。')
    expect(render().performanceByShot.size).toBe(0)
  })

  it('resolves a trigger crossing a shot boundary at the shot in which its cue finishes', () => {
    const { group, shots, events } = fixture()
    const rows = group.performanceTimeline!
    rows[0].shotSegments = ['甲平缓地说：“我已经查过', '所有记录，从离开房间到再次回来，', '没有人碰过那份文件，', '所以能解释这件事的人只有你们两个。”']
    const reaction = rows[1]
    expect(composePerformanceTimeline(group, shots, events, true, undefined, true).issues.some(issue => issue.path.endsWith('.trigger.at'))).toBe(true)
    reaction.start = 6
    reaction.end = 12
    reaction.trigger!.at = 6
    expect(composePerformanceTimeline(group, shots, events, true, undefined, true).issues).toEqual([])
  })

  it('uses the actual cut state when an old camera summary anticipates a later action', () => {
    const { group, shots, events } = fixture()
    shots[1].summary = '乙已经松手，转过身去。'
    shots[1].worldContinuity = { end: { characters: [{ name: '乙', actionPhase: '手指仍在收紧', gazeTarget: '甲' }], props: [] } } as Shot['worldContinuity']
    const built = composePerformanceTimeline(group, shots, events, true, undefined, true)
    expect(built.performanceByShot.get('S1')).toBe('12秒切点　乙：手指仍在收紧（视线：甲）')
    expect(built.performanceByShot.get('S1')).not.toContain('已经松手')
  })

  it('rejects a running event spanning an explicit time jump even wholly inside one node', () => {
    const { group, shots, events } = fixture()
    shots[2].worldContinuity = { transition: { kind: 'timeJump', basis: '翌日清早' } } as Shot['worldContinuity']
    const built = composePerformanceTimeline(group, shots, events, true, undefined, true)
    expect(built.issues.some(issue => issue.message.includes('跳时'))).toBe(true)
  })

  it('rejects a number in place of an action but preserves a literal spoken line about that number', () => {
    const { group, shots, events } = fixture()
    events[2].text = '续表演2'
    const render = () => composePerformanceTimeline(group, shots, events, true, undefined, true)
    expect(render().issues.some(issue => issue.message.includes('只有表演编号'))).toBe(true)
    events[2].text = '丙说：『续表演2』。'
    expect(render().issues).toEqual([])
    expect(render().performanceByShot.get('S2')).toContain(events[2].text)
  })

  it('offers only the final sentence of an event ending at this cut for state deduplication', () => {
    const { group, shots, events } = fixture()
    events[2].text = '丙收紧拳头。丙右手停稳。'
    group.performanceTimeline![2].end = 18
    const built = composePerformanceTimeline(group, shots, events, true, undefined, true)
    expect([...built.finalActionsByShot!.get('S2')!]).toEqual(['丙右手停稳'])
    group.performanceTimeline![2].end = 17
    expect(composePerformanceTimeline(group, shots, events, true, undefined, true).finalActionsByShot!.get('S2')!.size).toBe(0)
  })

  it('renders a single-shot event locally without repeating its prose at group level', () => {
    const f = fixture()
    f.events = [f.events[0]]
    f.shots = [{ ...f.shots[0], duration: 24 }]
    f.group.shotIds = ['S0']
    f.group.performanceTimeline = [f.group.performanceTimeline![0]]
    const built = render(f)
    expect(built.issues).toEqual([])
    expect(built.header).toBe('')
    expect(built.performanceByShot.get('S0')).toBe(`- 表演1（0s–24s）：${speech}`)
  })

  it('allows an empty return shot covered by the union of continuing formal events', () => {
    const f = fixture()
    f.events.forEach(event => { delete event.estSeconds })
    f.group.performanceTimeline![0].end = 21
    f.group.performanceTimeline![2].end = 24
    expect(render(f).issues).toEqual([])
    expect(render(f).performanceByShot.get('S3')).toContain('18s–21s：承接表演1')
    expect(render(f).performanceByShot.get('S3')).toContain('18s–24s：承接表演3')
  })

  it('rejects a gap in an empty shot even if an existing event covers part of it', () => {
    const f = fixture()
    delete f.events[0].estSeconds
    f.group.performanceTimeline![0].end = 20
    expect(messages(f)).toContain('完整覆盖')
    expect(render(f).performanceByShot.size).toBe(0)
  })

  it('allows an explicitly authored environment shot from 6s to 9s without inventing an acting event', () => {
    const f = fixture()
    f.events = [{ ...f.events[0], text: '甲轻声说：“我知道了。”', estSeconds: 6 }]
    f.shots = [f.shots[0], { ...f.shots[1], eventIds: [], duration: 3, environmentOnly: true,
      summary: '窗外树叶在风中摆动。', framing: '树叶特写', sound: '风吹树叶的沙沙声。' }]
    f.group.shotIds = f.shots.map(shot => shot.id)
    f.group.performanceTimeline = [{ eventId: '__speech', start: 0, end: 6 }]
    const built = render(f)
    expect(built.issues).toEqual([])
    expect(built.performanceByShot.get('S1')).toContain('画面仅呈现环境或物件')
    expect(built.performanceByShot.get('S1')).not.toContain('承接表演')
    expect(f.events).toHaveLength(1)
  })

  it('keeps offscreen dialogue flowing across an environment shot when authored timing overlaps it', () => {
    const f = fixture()
    f.shots[3].environmentOnly = true
    const built = render(f)
    expect(built.issues).toEqual([])
    expect(built.performanceByShot.get('S3')).toContain('位于画外')
    expect(built.performanceByShot.get('S3')).toContain('18s–24s：承接表演1')
    expect(built.header.split(speech)).toHaveLength(2)
  })

  it('accepts an explicit empty timeline only for a group with no owned formal events and authored environment shots', () => {
    const f = fixture()
    f.events = []
    f.shots = [{ ...f.shots[3], duration: 3, environmentOnly: true }]
    f.group.shotIds = ['S3']
    f.group.performanceTimeline = []
    expect(validatePerformanceTimeline([], 'timeline')).toEqual([])
    expect(render(f).issues).toEqual([])
    expect(render(f).header).toBe('')
    expect(render(f).performanceByShot.get('S3')).toContain('画面仅呈现环境或物件')
    delete f.group.performanceTimeline
    expect(messages(f)).toContain('其所在组的显式时间线')
  })

  it('rejects an empty timeline when a formal speech event still belongs to the group', () => {
    const f = fixture()
    f.group.performanceTimeline = []
    f.shots.forEach(shot => { shot.environmentOnly = true })
    expect(messages(f)).toContain('缺少时间线条目')
    expect(render(f).performanceByShot.size).toBe(0)
  })

  it('allows an entirely environmental picture to carry a formal offscreen speech event once', () => {
    const f = fixture()
    f.events = [f.events[0]]
    f.shots = [{ ...f.shots[0], duration: 24, environmentOnly: true }]
    f.group.shotIds = ['S0']
    f.group.performanceTimeline = [{ eventId: '__speech', start: 0, end: 24 }]
    const built = render(f)
    expect(built.issues).toEqual([])
    expect(built.performanceByShot.get('S0')?.split(speech)).toHaveLength(2)
    expect(built.performanceByShot.get('S0')).toContain('位于画外')
    expect(built.performanceByShot.get('S0')).not.toContain('无新增人物表演')
  })

  it('retains the old path when no timeline was authored, unless this run requires coverage', () => {
    const f = fixture()
    f.shots.pop()
    f.group.shotIds.pop()
    delete f.group.performanceTimeline
    expect(render(f)).toEqual({ issues: [], header: '', performanceByShot: new Map() })
    const required = composePerformanceTimeline(f.group, f.shots, f.events, true)
    expect(required.issues[0].message).toContain('要求逐组')
    expect(required.header).toBe('')
  })

  it('does not let an empty shot borrow permission from another group with a timeline', () => {
    const f = fixture()
    delete f.group.performanceTimeline
    expect(messages(f)).toContain('其所在组的显式时间线')
  })

  it.each([
    ['duplicate timeline event', (f: ReturnType<typeof fixture>) => f.group.performanceTimeline!.push({ ...f.group.performanceTimeline![0] }), '只声明一次'],
    ['missing timeline event', (f: ReturnType<typeof fixture>) => f.group.performanceTimeline!.splice(1, 1), '缺少时间线'],
    ['unknown or foreign event', (f: ReturnType<typeof fixture>) => f.group.performanceTimeline!.push({ eventId: '__foreign', start: 0, end: 1 }), '已归属的事件'],
    ['outside group', (f: ReturnType<typeof fixture>) => { f.group.performanceTimeline![0].end = 25 }, '超出'],
    ['no overlap with owner shot', (f: ReturnType<typeof fixture>) => { f.group.performanceTimeline![1].start = 12; f.group.performanceTimeline![1].end = 18 }, '实际交集'],
    ['duplicate ownership', (f: ReturnType<typeof fixture>) => f.shots[3].eventIds.push('__speech'), '唯一归属'],
    ['missing formal event', (f: ReturnType<typeof fixture>) => f.events.shift(), '正式表演缺失'],
    ['duplicate formal event', (f: ReturnType<typeof fixture>) => f.events.push({ ...f.events[0] }), '正式表演缺失'],
  ])('reports %s without inventing replacement prose', (_name, change, wanted) => {
    const f = fixture()
    change(f)
    const built = render(f)
    expect(built.issues.some(issue => issue.message.includes(wanted))).toBe(true)
    expect(built.header).toBe('')
    expect(built.performanceByShot.size).toBe(0)
  })

  it.each([
    ['reaction before trigger', (f: ReturnType<typeof fixture>) => { f.group.performanceTimeline![1].trigger!.at = 5 }, '不能早于'],
    ['trigger outside source', (f: ReturnType<typeof fixture>) => { f.group.performanceTimeline![1].trigger!.at = 25 }, '来源事件的时间窗'],
    ['unsubstantiated cue', (f: ReturnType<typeof fixture>) => { f.group.performanceTimeline![1].trigger!.cue = '原文没有这句' }, '逐字存在'],
    ['foreign trigger', (f: ReturnType<typeof fixture>) => { f.group.performanceTimeline![1].trigger!.eventId = '__foreign' }, '触发来源须为本组'],
    ['self trigger', (f: ReturnType<typeof fixture>) => { f.group.performanceTimeline![1].trigger!.eventId = '__listener_a' }, '不能引用自身'],
  ])('rejects %s', (_name, change, wanted) => {
    const f = fixture()
    change(f)
    expect(messages(f)).toContain(wanted)
  })

  it('rejects a trigger cycle even when all declared timestamps are simultaneous', () => {
    const f = fixture()
    f.group.performanceTimeline![0].trigger = { eventId: '__listener_a', at: 0, cue: '收紧手指' }
    f.group.performanceTimeline![1].start = 0
    f.group.performanceTimeline![1].trigger!.at = 0
    expect(messages(f)).toContain('形成循环')
  })

  it('requires an authored reason for shortening an estimate but does not sum simultaneous estimates', () => {
    const f = fixture()
    // 24 + 6 + 3 seconds of concurrent events legitimately fit a 24-second group.
    expect(render(f).issues).toEqual([])
    f.events[0].estSeconds = 25
    expect(messages(f)).toContain('短于表演估时')
    f.group.performanceTimeline![0].timingBasis = '重新试读为24秒；删除了估时中重复计算的同步放杯动作，台词与必要停顿未减少。'
    expect(render(f).issues).toEqual([])
  })

  it.each([null, {}, [null], [{ eventId: 'E', start: true, end: 3 }], [{ eventId: 'E', start: 0, end: 0 }],
    [{ eventId: 'E', start: 0.5, end: 3 }], [{ eventId: 'E', start: 0, end: Number.POSITIVE_INFINITY }],
    [{ eventId: 'E', start: 0, end: 3, trigger: null }], [{ eventId: 'E', start: 0, end: 3, trigger: {} }],
    [{ eventId: 'E', start: 0, end: 3, timingBasis: ' ' }],
  ])('handles malformed input %j without throwing', value => {
    expect(validatePerformanceTimeline(value, 'timeline').length).toBeGreaterThan(0)
    const f = fixture()
    f.group.performanceTimeline = value as PerformanceTiming[]
    expect(() => render(f)).not.toThrow()
    expect(render(f).issues.length).toBeGreaterThan(0)
    expect(render(f).header).toBe('')
  })
})
