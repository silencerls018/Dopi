import { describe, expect, it } from 'vitest'
import { mergeBreakdownUnit, type RawProject } from './originalBreakdownMerge'
import { withLocationHeadings } from './originalBreakdownUnits'

const line = '群臣乙（色厉内荏）：你堵不住整个王国的嘴！'
const draft = {
  roles: [], rows: [], scene_index: [{ sc: '1-1', scname: '王宫大道' }],
  assets: { 人物资产: [], 场景资产: [], 道具资产: [] },
  source_check: { '1-1': [{ quote: line, props: [] }] },
}
const submit = (changes: RawProject) => mergeBreakdownUnit(null, { ...draft, ...changes }, line,
  { mode: 'builtin', source: 'test', fingerprint: 'test' })

describe('分段工作稿校验反馈', () => {
  it('区分空数组、未传的数组和误传的对象', () => {
    expect(submit({}).raw.assets).toEqual(draft.assets)
    expect(() => submit({ rows: undefined })).toThrow('rows 应为数组，实际为缺失')
    expect(() => submit({ assets: { ...draft.assets, 道具资产: {} } }))
      .toThrow('assets.道具资产 应为数组，实际为对象')
    expect(() => submit({ assets: { ...draft.assets, 道具资产: [{}] } }))
      .toThrow('assets.道具资产[0] 应为数组，实际为对象')
  })

  it('在类型报错中定位具体场次、摘句序号和字段', () => {
    expect(() => submit({ source_check: { '1-1': [...draft.source_check['1-1'], { quote: line, props: '无' }] } }))
      .toThrow('source_check["1-1"][1].props 应为数组，实际为字符串')
  })

  it('给出需按原文修订的摘句路径，并拒绝拼错的字', () => {
    expect(() => submit({ source_check: { '1-1': [{ quote: line.replace('荏', '荿') }] } }))
      .toThrow(/source_check\["1-1"\]\[0\]\.quote.*从本段剧本原文直接复制/)
  })
})

describe('分段人物关系证据', () => {
  const heading = '场 1 旧车站寄存处 内景 日'
  const quote = '林青抱住儿子程远。'
  const lines = ['门开了。', '时钟停了。', '一阵风吹过。', '她跑进来。']
  const script = ['《寄存处》- The Station', '', heading, ...lines, quote].join('\n')
  const relation = { from: 'L', to: 'C', label: '母子', sceneId: '1', quote, direction: 'mutual' }
  const entries = lines.map(quote => ({ quote, note: '动作' }))
  const segment = {
    ...draft, roles: [{ key: 'L', name: '林青' }, { key: 'C', name: '程远' }],
    scene_index: [{ sc: '1', scname: '旧车站寄存处' }], source_check: { '1': entries },
    meta: { character_relations: [relation] },
  }
  const merge = (changes: RawProject = {}, text = script) => mergeBreakdownUnit(null, { ...segment, ...changes }, text,
    { mode: 'builtin', source: 'test', fingerprint: 'test' }, true, true).raw

  it('只补本场逐字命中的漏登摘句，不改原稿或虚构出场资产', () => {
    const raw = merge({ meta: { character_relations: [relation, relation] } })
    expect(raw.source_check).toEqual({ '1': [...entries, { quote, note: '人物关系原文依据' }] })
    expect(raw.meta).toMatchObject({ character_relations: [relation] })
    expect(entries).toHaveLength(4)
    expect(withLocationHeadings(raw, script).scene_index).toEqual([{ ...segment.scene_index[0], source_heading: heading }])
  })

  it('已有摘句覆盖关系证据时不重复登记', () => {
    const source_check = { '1': [{ quote: '她跑进来。 ' + quote, note: '已有依据' }] }
    expect(merge({ source_check }).source_check).toEqual(source_check)
  })

  it('识别数字补零且忽略跨行对白中引用的场次标题', () => {
    const text = script.replace('场 1', '场 01') + '\n程远：“纸上写着\n场 2 老宅 内景 夜\n我不明白。”'
    const raw = merge({}, text)
    expect(withLocationHeadings(raw, text).scene_index).toEqual([
      { ...segment.scene_index[0], source_heading: '场 01 旧车站寄存处 内景 日' },
    ])
    expect(merge({}, script.replace(heading, 'SC01 寄存处')).source_check).toEqual(raw.source_check)
  })

  it('拒绝场号不符、跨场、标题前、无场号和重复场号等无法唯一定位的证据', () => {
    for (const text of [
      script.replace('场 1', '场 2'), script.replace(quote, '场 2 老宅 内景 夜\n' + quote),
      quote + '\n' + script.replace(quote, ''), script.replace(heading, ''),
      script.replace(quote, heading + '\n' + quote), script + '\n' + quote,
    ]) expect(() => merge({}, text)).toThrow('source_check 中登记人物关系')
    expect(() => merge({ scene_index: [{ ...segment.scene_index[0], source_heading: '错误标题' }] })).toThrow('source_check')
  })

  it('保留角色、关系、摘句及原有 source_check 格式校验', () => {
    for (const bad of [{ from: 'X' }, { to: 'L' }, { direction: 'forward' }, { sceneId: '2' }, { quote: '她抱住儿子。' }]) {
      expect(() => merge({ meta: { character_relations: [{ ...relation, ...bad }] } })).toThrow('人物关系')
    }
    expect(() => merge({ source_check: { '1': [] } })).toThrow('缺少原文摘句')
    expect(() => merge({ source_check: { '1': { quote } } })).toThrow('应为数组')
    expect(() => merge({ source_check: { '1': [{ quote: lines[0], props: '无' }] } })).toThrow('props 应为数组')
  })
})
