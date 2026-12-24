import { describe, expect, it } from 'vitest'
import { splitBreakdownUnits } from '../shared/drama/originalBreakdownUnits'
import { selectBreakdownScope } from './analysisScope'

const all = splitBreakdownUnits([
  '第一集 归来', 'SC01 站台', 'SC02 候车室',
  'EP.02 远行', '第二场 车厢', '第三场 车头',
  '第二十集 重逢', 'SC20 广场',
].join('\n'))

describe('画布拆资产的实际剧本范围', () => {
  it.each([
    ['帮我拆第二集资产', [2, 3]],
    ['请拆第２集的资产', [2, 3]],
    ['拆 EP. 02 的资产', [2, 3]],
    ['把 EP02SC03 的资产拆出来', [3]],
    ['第二集第3场拆资产', [3]],
    ['第2集第2场拆资产', [2]],
    ['拆第一集 SC02 的资产', [1]],
    ['拆 SCENE #03 资产', [3]],
    ['拆第 3 场资产', [3]],
    ['拆第 20 集资产', [4]],
    ['拆第2集第3场和第2场的资产', [2, 3]],
  ] as const)('%s，原话优先于漏传、错传或多传的工具参数', (command, indices) => {
    const expected = { units: indices.map(i => all[i]), isWhole: false }
    expect(selectBreakdownScope(all, {}, command)).toEqual(expected)
    expect(selectBreakdownScope(all, { episode: '第一集', scenes: ['01', '02'] }, command)).toEqual(expected)
  })

  it.each(['拆第二场资产', '拆 SC02 的资产', '拆 SC30 的资产', '拆第5集资产', '拆第1集第3场的资产'])(
    '%s，原文找不到或跨集重号时不猜', command => {
      expect(() => selectBreakdownScope(all, { episode: '第一集' }, command)).toThrow(/无法唯一确定/u)
    })

  it('只有明确的分集场号才能以场号推断分集', () => {
    const slates = splitBreakdownUnits('1-1 开场\n02-01 晚餐\n2—03A 书房')
    expect(selectBreakdownScope(slates, {}, '拆第二集资产').units).toEqual(slates.slice(1))
    expect(selectBreakdownScope(slates, {}, '拆 2-1 资产').units).toEqual([slates[1]])
    expect(selectBreakdownScope(slates, {}, '拆 EP2 SC03A 资产').units).toEqual([slates[2]])
    expect(() => selectBreakdownScope(slates, {}, '拆第1场资产')).toThrow(/集号/u)
    expect(() => selectBreakdownScope(splitBreakdownUnits('SC02 车厢'), {}, '拆第2集资产')).toThrow(/集号/u)
  })

  it('精确读取括号、插场与中英文组合场号，保留原文并排除同前缀的其他场次', () => {
    const text = '【第一集】\n【场景一】屋顶\nA\n【1-1A】机舱\nB\n【1-10】海边\nC\n[第2集]【第一场】仓库\nD\n2.2 人行桥\nE'
    const units = splitBreakdownUnits(text)
    for (const [i, code] of ['1-1', '1-1A', '1-10', '2-1', '2-2'].entries()) {
      expect(selectBreakdownScope(units, {}, '拆 ' + code + ' 的资产').units).toEqual([units[i]])
    }
    expect(selectBreakdownScope(units, { scenes: ['1-1A'] }).units).toEqual([units[1]])
    expect(() => selectBreakdownScope([units[2]], { scenes: ['1-1'] })).toThrow(/无法唯一确定/u)
    expect(() => selectBreakdownScope(units, {}, '拆第一场资产')).toThrow(/无法唯一确定/u)
    expect(units.map(u => u.text).join('')).toEqual(text)
  })

  it('不把创作区虚拟场号或冲突集号当作正式资产场号', () => {
    const units = splitBreakdownUnits('【第二集】\n夜·内·仓库\n灯光亮了。\n【1-3】车站')
    expect(() => selectBreakdownScope(units, {}, '拆 2-1 资产')).toThrow(/无法唯一确定/u)
    expect(() => selectBreakdownScope(units, {}, '拆 2-3 资产')).toThrow(/无法唯一确定/u)
    expect(() => selectBreakdownScope(units, {}, '拆 1-3 资产')).toThrow(/无法唯一确定/u)
  })

  it('这场必须能唯一定位到有场标题的原文，不能用整份剧本兜底', () => {
    const command = '帮我拆这场的资产'
    expect(() => selectBreakdownScope(all, {}, command)).toThrow(/场次/u)
    expect(() => selectBreakdownScope(all, { scenes: ['01', '02'] }, command)).toThrow(/场次/u)
    expect(() => selectBreakdownScope(splitBreakdownUnits('没有场次标题的正文'), {}, command)).toThrow(/场次/u)
    expect(() => selectBreakdownScope([all[4]], { scenes: ['SC2'] }, command)).toThrow(/场次/u)
    expect(selectBreakdownScope(all, { scenes: ['SC02'], episode: '第二集' }, command).units).toEqual([all[2]])
    expect(selectBreakdownScope(all, { scenes: ['候车室'] }, command)).toEqual({ units: [all[1]], isWhole: false })
    expect(selectBreakdownScope([all[0]], {}, command)).toEqual({ units: [all[0]], isWhole: false })
  })

  it('这集需要明确的集标记，不能把没有集号的剧本当成一集', () => {
    const command = '帮我拆这集资产'
    expect(() => selectBreakdownScope(all, {}, command)).toThrow(/集号/u)
    expect(() => selectBreakdownScope(splitBreakdownUnits('SC01 站台\nSC02 车厢'), {}, command)).toThrow(/集号/u)
    expect(selectBreakdownScope(all, { episode: '第二集' }, command).units).toEqual(all.slice(2, 4))
  })

  it('无法解析的区间不会被当作整剧或部分端点', () => {
    for (const command of ['拆第1、2集资产', '拆第1、2、3集资产', '拆第一集到第二集的资产', '拆第二集第2至3场资产'])
      expect(() => selectBreakdownScope(all, {}, command)).toThrow(/集号和场号/u)
  })

  it('全剧范围与资产库名称分开，普通快捷指令不把场次关联当作指定场次', () => {
    expect(selectBreakdownScope(all, { scenes: ['01'] }, '拆全剧资产')).toEqual({ units: all, isWhole: true })
    expect(selectBreakdownScope(all, {}, '拆第二集资产到全剧资产库')).toEqual({ units: all.slice(2, 4), isWhole: false })
    expect(selectBreakdownScope(all, {}, '请拆资产，将角色、场景、道具及场次关联交付到当前项目全剧资产库。'))
      .toEqual({ units: all, isWhole: true })
  })
})

it('旧工具沿用场名、编号、单元 ID 和剧本原顺序', () => {
  expect(selectBreakdownScope(all, {})).toEqual({ units: all, isWhole: true })
  expect(selectBreakdownScope(all, { episode: '归来', scenes: ['候车室', 'unit-1', '01'] }))
    .toEqual({ units: all.slice(0, 2), isWhole: false })
  expect(() => selectBreakdownScope(all, { scenes: [] })).toThrow(/一个或多个场次/u)
  expect(() => selectBreakdownScope(all, { scenes: [''] })).toThrow(/场名不能为空/u)
  expect(() => selectBreakdownScope(all, { episode: '另一集' })).toThrow(/集名不明确/u)
})
