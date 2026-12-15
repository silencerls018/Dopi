import { describe, expect, it } from 'vitest'
import { blockingExcerptPositions as positions } from './blockingExcerptPositions'

describe('positions witnessed in a single video node excerpt', () => {
  it('keeps a distinct ending for each cut, including intermediate and reversed movements', () => {
    expect(positions('队长站在门口。')).toEqual({ start: '队长站在门口', end: '队长站在门口' })
    expect(positions('队长站在门口。他走到窗边。')).toEqual({ start: '队长站在门口', end: '队长走到窗边' })
    expect(positions('队长从窗边走回门口。')).toEqual({ start: '队长在窗边', end: '队长走回门口' })
    expect(positions('队长滑到蓝线旁停下。')).toEqual({ end: '队长滑到蓝线旁停下' })
    expect(positions('林岚走向门口，停下。')).toEqual({ end: '林岚走向门口，停下' })
    expect(positions('队长先站在门口随后走到蓝线旁。')).toEqual({ start: '队长先站在门口', end: '队长走到蓝线旁' })
  })

  it('replaces the superseded position for each actor and retains stationary witnesses', () => {
    const result = positions('林岚与程野站在门口。保安守在窗旁。林岚走到前台。程野离开大厅。')
    expect(result?.end).toBe('林岚走到前台；程野离开大厅；保安守在窗旁')
    expect(result?.start).toContain('程野站在门口')
    expect(positions('林岚走进办公室，随后走到桌边，最后退回门口。')?.end).toBe('林岚退回门口')
    expect(positions('林岚站在前台。次日。')?.end).toBeUndefined()
    expect(positions('林岚站在门口。程野站在窗边。两人走出大厅。')?.end).toBe('林岚走出大厅；程野走出大厅')
    expect(positions('林岚站在门口。程野站在窗边。灯灭了。她走出大厅。')).toBeUndefined()
  })

  it('never turns quoted, offscreen, negated, camera or hypothetical directions into a character on screen', () => {
    const lines = ['镜头移到窗边。', '林岚：“程野已经走到窗边。”', '旁白：队长走进冰场。',
      '林岚还没有走进大厅。', '林岚打算走到门口。', '如果下雨，队长走到门口。', '冰球滑到蓝线。']
    for (const line of lines) expect(positions(line), line).toBeUndefined()
    expect(positions('程野坐在椅上。\n“林岚站在门外！”')?.end).toBe('程野坐在椅上')
    expect(positions('NORA stands beside the door. NORA steps into the corridor.')).toEqual({
      start: 'NORA stands beside the door', end: 'NORA steps into the corridor',
    })
  })

  it('uses different witnessed positions for all three phases of the rink scene', () => {
    const first = positions('两队球员滑入冰场。\nADRIAN CROSS出现在队伍中央。\n裁判将冰球放在中圈。\n哨声响起。LUCAS赢下开球。')
    const second = positions('他迅速带球向前推进。Apex后卫上前封堵。DANIEL在侧翼卡住防守球员，为LUCAS创造空间。LUCAS完成射门。球被门将挡出。\n解说员\n“Northstar is playing with much more physical presence tonight!”\n（今晚的Northstar身体对抗明显增强！）\n第二次进攻。')
    const third = positions('Apex开始加强对LUCAS的身体冲撞。\nDANIEL不断回防，封堵对方的推进路线。\n**VICTOR**\n“Daniel, stay disciplined.”\n第一节结束。比分：0比0。')
    expect(first?.end).toContain('ADRIAN CROSS出现在队伍中央')
    expect(first?.end).not.toMatch(/LUCAS|裁判在中圈/)
    expect(second?.end).toContain('DANIEL在侧翼卡住防守球员')
    expect(second?.end).not.toMatch(/门将|解说员|回防/)
    expect(third?.end).toContain('DANIEL不断回防，封堵对方的推进路线')
    expect(third?.end).not.toMatch(/VICTOR|比分|侧翼/)
  })

  it('tracks the fall, the separation, and the post-game conversation in three distinct excerpts', () => {
    const hit = positions('LUCAS带球突破。对方后卫突然从侧面撞击LUCAS。LUCAS摔倒。DANIEL迅速滑向对方球员。')
    expect(hit).toEqual({ start: 'LUCAS带球突破', end: 'LUCAS摔倒；DANIEL迅速滑向对方球员' })
    const fight = positions('DANIEL推了对方一把。对方反推回来。两人扭打在一起。裁判立刻吹哨，将两人分开。DANIEL被判罚。比赛结束。')
    expect(fight).toEqual({ start: 'DANIEL推了对方一把', end: '裁判将DANIEL与对方分开' })
    expect(positions('LUCAS摘下头盔，愤怒地看着DANIEL。VICTOR走过来。DANIEL没有辩解。')).toEqual({
      start: 'LUCAS愤怒地看着DANIEL', end: 'LUCAS愤怒地看着DANIEL；VICTOR走过来',
    })
    expect(positions('LUCAS险些摔倒。镜头看着DANIEL。')).toBeUndefined()
    expect(positions('LUCAS坐在冰上，望向DANIEL。')?.end).toBe('LUCAS坐在冰上，望向DANIEL')
  })

  it('keeps the positions depicted in each last shot separately from events in the script', () => {
    expect(positions('硬切约45°俯拍小全景，LUCAS还坐在冰上，DANIEL和对手在边板附近对峙。')?.end)
      .toBe('LUCAS还坐在冰上；DANIEL和对手在边板附近对峙')
    expect(positions('硬切约45°俯拍小全景，DANIEL独自坐在受罚席，场上五人退防。')?.end)
      .toBe('DANIEL独自坐在受罚席；场上五人退防')
    expect(positions('硬切约45°俯拍小全景，三人站在冰面中央，受罚席还空着。')?.end)
      .toBe('三人站在冰面中央')
  })
})
