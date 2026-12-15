import { describe, expect, it } from 'vitest'
import { blockingTimedEnding as ending } from './blockingTimedEnding'

describe('timed video node endings', () => {
  it('reads the final authored framing of three distinct rink shots', () => {
    const title = 'SCENE 10 · 节点 01 · 从侧面撞来 · 20 秒'
    expect(ending('16–19 秒｜两人胸口顶在一起。\n19–20 秒｜硬切约45°俯拍小全景，LUCAS还坐在冰上，DANIEL和对手在边板附近对峙。', title))
      .toBe('LUCAS还坐在冰上；DANIEL和对手在边板附近对峙')
    expect(ending('19–20 秒｜硬切约45°俯拍小全景，DANIEL独自坐在受罚席，场上五人退防。', '少打一人｜20 秒'))
      .toBe('DANIEL独自坐在受罚席；场上五人退防')
    expect(ending('21–22 秒｜硬切约45°俯拍小全景，三人站在冰面中央，受罚席还空着。', '名单上没有你｜22 秒'))
      .toBe('三人站在冰面中央')
  })

  it('uses a complete ordered timeline without a duration and rejects ambiguous or truncated timings', () => {
    const plan = '0–3秒｜林岚站在门口。\n3–5秒｜林岚坐在长椅旁。'
    expect(ending(plan)).toBe('林岚坐在长椅旁')
    expect(ending(plan.replace('3–5','2–5'), '5秒')).toBeUndefined()
    expect(ending(plan.replace('3–5','4–5'))).toBeUndefined()
    expect(ending(plan, '8秒')).toBeUndefined()
    expect(ending(plan + '\n3–5秒｜林岚站在柜台前。', '5秒')).toBeUndefined()
    expect(ending('3–5秒｜林岚坐在长椅旁。')).toBeUndefined()
  })

  it('never takes an early position when the final beat is blank, spoken, or solely about the camera', () => {
    const begin = '0–4秒｜林岚站在窗边。\n4–5秒｜'
    for (const tail of ['', '黑屏。', '镜头移到窗边。', '俯拍站在窗边的林岚。', '“镜头转过来，我就走到门外。”', '45°。']) {
      expect(ending(begin + tail, '5秒')).toBeUndefined()
    }
    expect(ending('林岚坐在受罚席。', '20秒')).toBeUndefined()
  })
})
