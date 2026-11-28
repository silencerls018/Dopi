import { describe, expect, it } from 'vitest'
import { roleReadingInstructions } from './roleReadingContext'

const context = { scriptTitle: '夜航', fullScript: '完整剧本', currentLabel: '当前场次 1-2', currentText: '当前场内容', updatedAt: 1 }

describe('roleReadingInstructions', () => {
  it('gives director and screenwriter the full script while focusing current page', () => {
    expect(roleReadingInstructions('director', '分析一下', context)).toContain('完整剧本')
    expect(roleReadingInstructions('director', '这场戏怎么拍', context)).toContain('当前激活页面：当前场次 1-2')
    expect(roleReadingInstructions('screenwriter', '改对白', context)).toContain('【完整剧本文稿】')
    expect(roleReadingInstructions('film-director', '创作', context)).toContain('【完整剧本文稿】')
  })

  it('provides current-page facts without inventing permissions or requiring a response format', () => {
    const result = roleReadingInstructions('cinematographer', '设计运镜', context)
    expect(result).toContain('未附带完整剧本文稿')
    expect(result).not.toContain('阅读权限')
    expect(result).not.toContain('回复开头须')
    expect(result).toContain('当前场内容')
    expect(result).not.toContain('【完整剧本文稿】')
  })

  it('allows another department to read full script when explicitly requested', () => {
    expect(roleReadingInstructions('gaffer', '请通读完整剧本再设计表演', context)).toContain('【完整剧本文稿】')
  })

  it.each([
    ['director', '这场戏怎么拍'],
    ['screenwriter', '修改对白'],
    ['gaffer', '请通读全文'],
  ])('includes the source once when %s reads a page containing the whole script', (role, request) => {
    const script = '地上有二十几个烟头。\n他看向远处，停顿三秒，说：“他应该不会来了。”'
    const result = roleReadingInstructions(role, request, {
      ...context, fullScript: script, currentText: script, currentLabel: '当前页面（全文）',
    })
    expect(result.split(script)).toHaveLength(2)
    expect(result).toContain('【剧本名称变量】夜航')
    expect(result).toContain('【当前唯一工作页面：当前页面（全文）】\n本页即上方完整剧本。')
  })

  it('keeps a distinct scene and its revision instructions intact', () => {
    const script = '第一场：他等待。\n第二场：她离开。'
    const currentText = '只修改第二场，不改对白。\n\n第二场：她离开。'
    const result = roleReadingInstructions('director', '改一下', {
      ...context, fullScript: script, currentLabel: '修订目标 第二场', currentText,
    })
    expect(result).toContain(script)
    expect(result).toContain('【当前唯一工作页面：修订目标 第二场】\n' + currentText)
    expect(result).not.toContain('本页即上方完整剧本。')
  })

  it('does not attach unrelated pages or reuse a previous source version', () => {
    const fullScript = '第一场：旧对白。\n第二场：他离开。'
    const department = roleReadingInstructions('gaffer', '设计灯光', {
      ...context, fullScript, currentText: '第二场：他离开。',
    })
    expect(department).not.toContain('旧对白')
    expect(department).toContain('第二场：他离开。')
    const newScript = '第一场：新对白。\n第二场：他留下。'
    const director = roleReadingInstructions('director', '继续', {
      ...context, fullScript: newScript, currentText: newScript,
    })
    expect(director.split(newScript)).toHaveLength(2)
    expect(director).not.toContain('旧对白')
  })
})
