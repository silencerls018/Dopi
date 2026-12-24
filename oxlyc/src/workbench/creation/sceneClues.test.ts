import { describe, expect, it } from 'vitest'
import { collectSceneClues } from './sceneClues'

describe('scene clues shown with their original line', () => {
  it('distinguishes speakers from performance notes, action prefixes and references in dialogue', () => {
    const text = ['林夏（低声）：他忘了手机。', '小雪兴奋贪财os：钥匙也丢了！', '小雪嘟囔：算了。',
      '小雪双眼瞪大：怎么回事？', '谢扬连忙摆手：等等。', '周明猛地抬头：什么？', '△镜头停在一封信上。'].join('\n')
    expect(collectSceneClues(text)).toEqual({
      lines: [{ name: '林夏', line: 0 }, { name: '小雪', line: 1 }], props: [], cues: [],
    })
  })
  it('supports proper English names, shot types and actual props, with no inferred coverage', () => {
    const clues = collectSceneClues('CARLOS (V.O.)\nWhere is she?\n特写：门卡。\nCLOSE UP - Terminal\n△他拿起门卡和对讲机。')
    expect(clues.lines).toEqual([{ name: 'CARLOS', line: 0 }])
    expect(clues.props).toEqual([{ name: '门卡', line: 2 }, { name: '对讲机', line: 4 }])
    expect(clues.cues.map(item => item.line)).toEqual([2, 3])
  })
  it('keeps production notes out of dialogue and props mentioned in separate spoken lines out of the scene', () => {
    const text = '林夏（压低声音）\n把手机给我。\n林浩：\n你见过他的钥匙吗？\n焦距：85mm\n构图：居中\n切至：天台\n内景：教室\n黑场：海浪声'
    const clues = collectSceneClues(text)
    expect(clues.lines).toEqual([{ name: '林夏', line: 0 }, { name: '林浩', line: 2 }])
    expect(clues.props).toEqual([])
  })
})
