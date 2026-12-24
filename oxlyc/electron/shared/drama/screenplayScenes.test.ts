import { describe, expect, it } from 'vitest'
import { isScriptHeading, splitBreakdownUnits } from './originalBreakdownUnits'
import { normalizeSceneCode, parseScriptScenes } from './screenplayScenes'

describe('shared screenplay boundaries', () => {
  it('indexes unnumbered web drama scenes and compact numbered scenes across episodes', () => {
    const original = [
      '《回声》', '第一集', '夜 内 修理厂', '电流声。', '日 内 接待室', '他点头。', '日 外 街道', '人群散开。',
      '第二集', '2-1日 内 办公位', '窗帘合上。', '2-2 夜 内 会议室', '灯光亮起。',
    ].join('\r\n')
    const scenes = parseScriptScenes(original)
    expect(scenes.map(s => s.code)).toEqual(['1-1', '1-2', '1-3', '2-1', '2-2'])
    expect(scenes[0]).toMatchObject({ startLine: 2, virtual: true, title: '1-1 夜 内 修理厂' })
    expect(scenes[2].endLine).toBe(7)
    const units = splitBreakdownUnits(original)
    expect(units.map(u => u.label)).toEqual(scenes.map(s => s.heading))
    expect(units.map(u => u.episode)).toEqual(scenes.map(s => s.episode))
    expect(units.map(u => u.text).join('')).toBe(original)
  })

  it('distinguishes recurring scene numbers by episode, preserving the literal slate', () => {
    const text = '第一集 苏醒\n第一场 仓库\n对白。\nEP.02\nSCENE 01 仓库\n第二天，他才醒来。\n第十集 第三场 台阶\n她下楼。'
    const scenes = parseScriptScenes(text)
    expect(scenes.map(s => s.code)).toEqual(['1-1', '2-1', '10-3'])
    expect(scenes.map(s => [s.startLine, s.endLine])).toEqual([[1, 2], [4, 5], [6, 7]])
    expect(splitBreakdownUnits(text).map(s => s.label)).toEqual(['第一场 仓库', 'SCENE 01 仓库', '第十集 第三场 台阶'])
  })

  it('keeps insertion letters, does not consume numbers from other slates or change source text', () => {
    const script = '1-1 起点\n1－1Ａ 站台\n1 - 1b 候车室\n01—02 车厢\nINT. CARRIAGE - DAY\n1-10 远方'
    const scenes = parseScriptScenes(script)
    expect(scenes.map(s => normalizeSceneCode(s.code))).toEqual(['1-1','1-1A','1-1B','1-2','1-3','1-10'])
    expect(scenes[1].heading).toBe('1－1Ａ 站台')
    expect(splitBreakdownUnits(script)).toHaveLength(scenes.length)
  })

  it.each([
    ['第一集第一场', '1-1'], ['第二十集 第三场', '20-3'], ['SCENE 04A', '4A'], ['第十二场', '12'],
    ['０２－０４ａ', '2-4A'], ['1.2', '1-2'], ['01–02', '1-2'], ['EP.01SC03', '1-3'],
    ['【第一集】【第2场】', '1-2'], ['[01—02B]', '1-2B'], ['EP. #02 SCENE 10', '2-10'],
  ])('normalizes %s without partial matching', (query, expected) => {
    expect(normalizeSceneCode(query)).toBe(expected)
  })

  it.each([
    '1、内景 大厅', '2. 外景 天台', '1-1内 深海', '1.2 机库', '2.3 夜 内 岸边', '【外景】操场 黄昏',
    '01 内景 门厅', '23 日 外 山腰', 'INT./EXT. BOAT - DAY', 'EXT. BEACH - NIGHT', 'SCENE 3A',
    '夜·内·值班室', '内景，咖啡厅，日', '外景—操场—白天', '船舱 内 夜', '走廊·夜·内',
    '外 夜 桥头', '【夜·外·医院门口】', '早上 内/外景 七号机库', '【场景一】咖啡馆（内，日）',
    '1-2 天台', '1-1 张家小院', '1-1 米兰', '1-1S 夜 内 车库', '地铁车厢，内，夜', '第一场戏院 夜 外',
  ])('accepts %s in the editor and the production reader', heading => {
    expect(parseScriptScenes(heading)).toHaveLength(1)
    expect(isScriptHeading(heading)).toBe(true)
    expect(splitBreakdownUnits(heading + '\n夜 内 会议室')).toHaveLength(2)
  })

  it.each([
    '1.5 秒后，电话响起。', '1.5秒之后', '1.75 米', '1-1 比分没有改变。', '2026-10-03', '1. 女主简介',
    '夜深了。', '李昂：日 内 医院，这段别说了。', '外面的天亮了。', '林夏：次日，她去了码头。', '第一场比赛马上开始。',
    '1–3 秒，镜头慢慢推进。', '4-8秒 | 景别：近景', '1.2s 镜头缓推', '1.2s后，门开了。',
    '1-2分钟后', '2-3 张照片。', '24-70mm 镜头', '3.5 mm', '2.35:1 超宽画幅', '0-3s 【特写】',
    '1-2个月后，春天来了。', '1.1 人物小传', '1.2 场景设定', '1.2 角色介绍', '12 日，警方发布通告。',
    '第一场戏刚结束。', '第一场雪落下，少年冲出家门。', '字幕：车站 夜 外', '林夏：船舱 内 夜',
    '第一场雪落下', '1-3s', '3-5s 视野慢慢变暗。',
  ])('does not split on %s', body => {
    expect(isScriptHeading(body)).toBe(false)
    const script = ['1-1 就位', body, '1-2 收工'].join('\n')
    expect(parseScriptScenes(script).map(s => s.code)).toEqual(['1-1','1-2'])
    expect(splitBreakdownUnits(script)).toHaveLength(2)
  })

  it('supports recovery of tasks created before both sets of new headings', () => {
    const text = '标题\n01 外景 跑道\n02 内景 车厢\n夜 内 舱门'
    expect(splitBreakdownUnits(text)).toHaveLength(3)
    expect(splitBreakdownUnits(text, 'legacy')).toHaveLength(2)
    expect(splitBreakdownUnits(text, false)).toHaveLength(1)
  })

  it('keeps bracketed episode and scene labels in the source despite mixed line endings', () => {
    const source = '【第一集】\r\n【场景一】屋顶\n信号消失。\r[第2集]【第三场】海滩\r\n【2-4A 夜 内 女主家】'
    const scenes = parseScriptScenes(source)
    expect(scenes.map(s => s.code)).toEqual(['1-1', '2-3', '2-4A'])
    const units = splitBreakdownUnits(source)
    expect(units.map(s => s.episode)).toEqual(['第一集', '第2集', '第2集'])
    expect(units.map(s => s.label)).toEqual(['【场景一】屋顶', '[第2集]【第三场】海滩', '【2-4A 夜 内 女主家】'])
    expect(units.map(s => s.text).join('')).toBe(source)
  })

  it('keeps quotes and subtitle cues together in both readers, without affecting old job boundaries', () => {
    const source = ['1-1 海岛', '台词', '1-2 灯塔', '她翻开笔记：“下面是题目。', '1-3 仓库', '第十集', '夜 外 林场', '你记得吗？”',
      '【字幕】', '夜 内 书房', '', '1-4 海边', '她说：“漏写了结束引号。', '1-5 田间', '“早。”'].join('\r\n')
    const titles = ['1-1 海岛', '1-2 灯塔', '1-4 海边', '1-5 田间']
    expect(parseScriptScenes(source).map(s => s.heading)).toEqual(titles)
    expect(splitBreakdownUnits(source).map(s => s.label)).toEqual(titles)
    expect(splitBreakdownUnits(source).map(s => s.text).join('')).toBe(source)
    for (const old of ['legacy', false] as const) {
      const units = splitBreakdownUnits(source, old)
      expect(units.map(u => u.label)).toContain('1-3 仓库')
      expect(units.map(u => u.text).join('')).toBe(source)
    }
  })

  it('resumes after a missing ASCII closing quote, preserving the next complete dialogue', () => {
    const source = '1-1 门口\n她说："不行。\n1-2 门内\n"听见了吗？\n夜 内 教室\n是试卷的题目。"\n1-3 一楼'
    expect(parseScriptScenes(source).map(s => s.code)).toEqual(['1-1', '1-2', '1-3'])
    expect(splitBreakdownUnits(source).map(s => s.label)).toEqual(['1-1 门口', '1-2 门内', '1-3 一楼'])
  })
})

describe('local story suggestions and user boundaries', () => {
  const prose = '机库里，林夏按下开关。\n与此同时，塔台响起警报。\n次日清晨，林夏走进审讯室。'
  it('offers virtual scenes only to the story editor and lookup, not asset production', () => {
    const scenes = parseScriptScenes(prose)
    expect(scenes.map(s => [s.code, s.reason])).toEqual([['1-1','initial'],['1-2','parallel'],['1-3','time']])
    expect(scenes.every(s => s.inferred && s.virtual)).toBe(true)
    expect(splitBreakdownUnits(prose)).toHaveLength(1)
    expect(parseScriptScenes('1-1 机库\n' + prose)).toHaveLength(1)
  })

  it('keeps dialogue, camera movement and brief scripts together', () => {
    expect(parseScriptScenes('她忽然想起了昨天的事。\n他说：“我看过那封信。\n次日清晨，怎么也找不到了。”\n特写：他手里的表。')).toEqual([])
    expect(parseScriptScenes('她抬头。\n他微笑。')).toEqual([])
    expect(parseScriptScenes('她回头看了一眼。\n与此同时，小林谈论塔台的往事。\n镜头转到特写。')).toEqual([])
  })

  it.each([
    ['三日后，村口再也没有人来。', 'time'], ['半个月后，工厂停工了。', 'time'],
    ['第二天一早，她来到医院。', 'time'], ['次日。\n医院门口，人群已散。', 'time'],
    ['另一边，远在千里外的火车站里，一盏灯亮了。', 'parallel'],
    ['切至：码头。', 'location'], ['△镜头切到审讯室。', 'location'], ['转场：医院夜色。', 'location'],
  ])('suggests an editable transition at %s', (transition, reason) => {
    const text = '林雪合上手中的信。\n' + transition
    expect(parseScriptScenes(text).map(x => x.reason)).toEqual(['initial', reason])
    expect(splitBreakdownUnits(text)).toHaveLength(1)
  })

  it.each([
    '与此同时，小林想到医院里的妈妈。', '与此同时，她离开办公室，走向楼道。', '镜头转到她身上。',
    '镜头转到她手中的怀表。', '画面切到：他的脸。', '转场至：特写。', '画面转到：近景。',
    '切至黑屏。', '字幕：\n次日清晨，她会来。', '00:00:02,200 --> 00:00:03,400\n五年后，他要离开。',
    '她说：“我读到「回家」了。\n次日清晨，有没有下一班船？”', '她说："书里写着\n次日清晨，地面结霜。"'
  ])('keeps a close-up, mentioned location or subtitle inside its passage for %s', text => {
    expect(parseScriptScenes('林雪合上手中的信。\n' + text)).toEqual([])
  })

  it('offers a working scene when the only explicit divider is an episode', () => {
    const text = '第一集\n她到达岸边。\n第二集\n他终于到了。\n第三集'
    expect(parseScriptScenes(text).map(s => [s.code, s.startLine, s.endLine, s.inferred]))
      .toEqual([['1-1', 1, 1, true], ['2-1', 3, 3, true]])
    expect(splitBreakdownUnits(text).map(s => s.label)).toEqual(['第一集', '第二集', '第三集'])
  })

  it('honors manual boundaries even when the draft had no scene headers', () => {
    const text = '\n第一句话。\n第二句话。\n第三句话。'
    const parts = parseScriptScenes(text, { splitBefore: [2, 2, 44] })
    expect(parts.map(s => [s.code, s.startLine, s.endLine, s.reason])).toEqual([
      ['1-1', 1, 1, 'manual'], ['1-2', 2, 3, 'manual'],
    ])
    expect(parseScriptScenes(prose, { mergeBefore: [2] })[1]).toMatchObject({ endLine: 2, reason: 'manual' })
    expect(parseScriptScenes(prose, { mergeBefore: [1, 2] })).toMatchObject([{ code: '1-1', startLine: 0, endLine: 2, reason: 'manual' }])
  })

  it('does not merge past an episode boundary or renumber explicit scenes', () => {
    const text = '第一集\n1-1 塔台\n电话响起。\n1-2 走廊\n她推开门。\n第二集\n2-1 夜 内 家'
    const scenes = parseScriptScenes(text, { splitBefore: [2], mergeBefore: [3, 6] })
    expect(scenes.map(s => [s.code, s.startLine, s.endLine])).toEqual([['1-1',1,1], ['1-3',2,4], ['2-1',6,6]])
  })
})
