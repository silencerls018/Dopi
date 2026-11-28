import { describe, expect, it } from 'vitest'
import { cthinkText } from './cthinkText'
import { bilingualLabel } from './simpaiLabels'

describe('C-Think display branding', () => {
  it('normalizes old names in server errors and mixed-case status messages', () => {
    expect(cthinkText('SIMPAI Studio 启动失败；simpai 连接中断')).toBe('C-Think AI 启动失败；C-Think AI 连接中断')
    expect(cthinkText('SimpAI_Studio backend error')).toBe('C-Think AI backend error')
    expect(cthinkText('simpai-local')).toBe('C-Think AI')
    expect(cthinkText('C-Think AI 已连接')).toBe('C-Think AI 已连接')
  })
  it('brands translated display labels without altering model identifiers', () => {
    const translations = { 'SimpAI style': 'SimpAI 风格' }
    expect(bilingualLabel('SimpAI style', translations)).toBe('C-Think AI 风格 / C-Think AI style')
    expect(Object.keys(translations)).toEqual(['SimpAI style'])
  })
})
