import { describe, expect, it } from 'vitest'
import { nextUnnamedGroupName } from './usePromptGroupShortcut'

describe('nextUnnamedGroupName', () => {
  it('从最小可用编号生成默认分组名', () => {
    const render = (index: number) => `未命名 ${index}`
    expect(nextUnnamedGroupName(['人物', '未命名 2'], render)).toBe('未命名 1')
    expect(nextUnnamedGroupName(['未命名 1', '未命名 2'], render)).toBe('未命名 3')
  })
})
