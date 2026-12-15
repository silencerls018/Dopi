import { describe, expect, it } from 'vitest'
import { mergeBreakdownUnit, type RawProject } from './originalBreakdownMerge'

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
