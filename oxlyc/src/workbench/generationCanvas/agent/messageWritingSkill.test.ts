import { expect, it } from 'vitest'
import type { NativeCanvasSkill } from '../../../../electron/shared/nativeCanvas'
import { messageWritingSkill } from './messageWritingSkill'

const skill: NativeCanvasSkill = { id: 'user:a', name: 'MJ.v8+', source: 'user', description: '', hasScripts: false }
const other = { ...skill, id: 'user:b', name: '书画' }
const match = (text: string) => messageWritingSkill(text, [skill, other], '', [])

it('selects a unique installed name only for an explicit writing request, with manual selection taking precedence', () => {
  expect(match('请用 MJ.v8+ 写一条提示词')).toBe(skill)
  expect(match('帮我用「书画」写一条生图提示词：细雨中的青石街')).toBe(other)
  expect(match('用书画写一个图片提示词，描述雨夜')).toBe(other)
  expect(messageWritingSkill('用 MJ.v8+ 写一条提示词', [skill, other], other.id, [])).toBe(other)
  expect(messageWritingSkill('用 MJ.v8+ 写一条提示词', [skill, { ...skill, id: 'another' }], '', [])).toBeUndefined()
})

it('matches original and custom names but never guesses between conflicting installs', () => {
  const renamed = { ...skill, displayName: '东方影像' }
  const both = [renamed, other]
  expect(messageWritingSkill('用「东方影像」写提示词', both, '', [])).toBe(renamed)
  expect(messageWritingSkill('用 MJ.v8+ 写提示词', both, '', [])).toBe(renamed)
  const conflict = [{ ...renamed, displayName: other.name }, other]
  expect(messageWritingSkill('用书画写提示词', conflict, '', [])).toBeUndefined()
  expect(messageWritingSkill('用书画写提示词', conflict, renamed.id, [])).toBe(conflict[0])
  expect(messageWritingSkill('用东方影像写提示词？', both, '', [])).toBeUndefined()
})

it('keeps questions, mentions, folder names, layout requests and library follow-ups out of the selected Skill', () => {
  for (const input of ['MJ.v8+', '什么是 MJ.v8+？', '用 MJ.v8+ 写一条提示词可以吗', '用 MJ.v8+ 写一条提示词？',
    '比如“用 MJ.v8+ 写一条提示词”', '不用 MJ.v8+ 写提示词', '用 MJ.v8++ 写提示词',
    '用 MJ.v8+ 整理画布', '按 MJ.v8+ 分组', '用 MJ.v8+ 写一条提示词：为资产库的卡片写词']) {
    expect(match(input)).toBeUndefined()
  }
  const history = [{ role: 'user', content: '资产库的提示词全部重写' }, { role: 'assistant', content: '用哪份规则？' }]
  expect(messageWritingSkill('用 MJ.v8+ 写一条提示词', [skill], '', history)).toBeUndefined()
})
