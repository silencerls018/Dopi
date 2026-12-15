import { describe, expect, it } from 'vitest'
import { sourceDialogueCoverage } from './crewSourceDialogue'
import { CREW_DELIVERY_HELP } from './crewDeliveryContract'

const check = (source: string, ...texts: string[]) => sourceDialogueCoverage(source, 18, ['林岚', '陈默'],
  texts.map((text, i) => ({ id: String(i), parentShotId: '门口', text })))

describe('frozen source dialogue in the current acting handoff', () => {
  it('preserves punctuation across independently authored beats, including an interleaved spoken reaction', () => {
    const source = '林岚（画外）：“既然你来了，就进去吧！”陈默问："真的？"'
    expect(check(source, '林岚说：「既然你来了，」', '陈默问：“真的？”', '林岚说：「就进去吧！」')).toEqual({ missing: [], notices: [] })
    const lost = check(source, '林岚说：「既然你来了，就进去！」', '陈默问：“真的？”')
    expect(lost.missing).toEqual([{ path: 'acting.events', message: expect.stringContaining('第18行 林岚') }])
  })
  it('detects dropped repetitions and an explicitly tagged voice with no quotes', () => {
    const result = check('林岚轻声说“走吧。”\n林岚：“走吧。”\n[VO] 来电人：信在我手上。', '林岚说“走吧。”')
    expect(result.missing.map(issue => issue.message)).toEqual([expect.stringContaining('第19行 林岚'), expect.stringContaining('第20行 来电人')])
  })
  it('keeps ambiguous unquoted directions advisory and excludes signs, examples and unknown role labels', () => {
    const source = '灯箱：“暂停营业”\n林岚看门上的「请进」。\n导演要求：“先找到台词。”\n林岚：过来。右手仍按着门。'
    expect(check(source, '林岚喊：“过来。”')).toEqual({ missing: [], notices: [{ path: 'acting.events', message: expect.stringContaining('第21行 林岚') }] })
  })
  it('reports swapped speakers even when the words match, without assigning a quotation or voiceover to a character', () => {
    const source = '林岚：“把信给我。”\n陈默：“明天再看。”'
    const swapped = check(source, '陈默说：「把信给我。」', '林岚说：“明天再看。”')
    expect(swapped.missing).toEqual([])
    expect(swapped.notices.map(issue => issue.message)).toEqual([
      expect.stringMatching(/第18行由林岚说.*标给陈默/), expect.stringMatching(/第19行由陈默说.*标给林岚/),
    ])
    for (const rendition of ['[VO] 陈默：“把信给我。”', '陈默说：“他只肯说『把信给我。』”', '陈默（引述）：“把信给我。”']) {
      expect(check('林岚：“把信给我。”', rendition).notices).toEqual([])
    }
    expect(check('林岚：“把信给我。”', '林岚攥着信封低声央求：“把信给我。”', '陈默说：“把信给我。”').notices).toEqual([])
  })
  it('publishes the same shot, performer and handoff fields in the compatibility SDK', () => {
    for (const field of ['shotSegments?:string[]', 'performer?:string', 'segmentText?', 'worldContinuity.end', '@名称：描述']) expect(CREW_DELIVERY_HELP).toContain(field)
    expect(CREW_DELIVERY_HELP).not.toContain('正文由程序放在组级')
  })
})
