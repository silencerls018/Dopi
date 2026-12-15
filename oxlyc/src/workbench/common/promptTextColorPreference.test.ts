import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import { EditorState } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { createPromptTextColorHighlightPlugin, findPromptTextColorRanges } from './promptTextColorHighlight'
import { normalizePromptTextColorRules, promptTextDisplayColor, PROMPT_TEXT_COLOR_PRESETS, setPromptTextColorRules, type PromptTextColorRule } from './promptTextColorPreference'

const rule: PromptTextColorRule = {
  id: 'colon',
  enabled: true,
  kind: 'range',
  scope: 'both',
  start: '：',
  end: '。',
  text: '',
  pattern: '',
  color: '#245B78',
  caseSensitive: true,
  wholeWord: false,
  includeStart: false,
  includeEnd: true,
  priority: 0,
}

describe('prompt text color rules', () => {
  it('adapts preset colors at display time without rewriting saved values or changing custom colors', () => {
    for (const color of [...PROMPT_TEXT_COLOR_PRESETS, '#245B78']) {
      expect(promptTextDisplayColor(color)).toMatch(/^light-dark\(#[\da-f]{6}, #[\da-f]{6}\)$/i)
      expect(normalizePromptTextColorRules([{ ...rule, color }])[0].color).toBe(color)
    }
    expect(promptTextDisplayColor('#A112F3')).toBe('#A112F3')
  })

  it('colors after the start marker through the end marker for every occurrence', () => {
    expect(findPromptTextColorRanges('人物：看向窗外。声音：雨声。', [rule])).toEqual([
      { from: 3, to: 8, color: '#245B78', ruleId: 'colon' },
      { from: 11, to: 14, color: '#245B78', ruleId: 'colon' },
    ])
  })

  it('colors to the paragraph end when no end marker is configured or found', () => {
    expect(findPromptTextColorRanges('灯光：低照度', [{ ...rule, end: '' }])[0]).toMatchObject({ from: 3, to: 6 })
    expect(findPromptTextColorRanges('灯光：低照度', [rule])[0]).toMatchObject({ from: 3, to: 6 })
  })

  it('ignores disabled or empty-start rules and normalizes unsafe colors', () => {
    expect(findPromptTextColorRanges('人物：看向窗外。', [{ ...rule, enabled: false }, { ...rule, id: 'empty', start: '' }])).toEqual([])
    expect(normalizePromptTextColorRules([{ id: 'x', enabled: true, start: ':', end: '.', color: 'red' }])[0].color).toBe('#245B78')
  })

  it('colors every exact Chinese or English keyword including names', () => {
    const keywordRule: PromptTextColorRule = {
      ...rule, id: 'name', kind: 'keyword', text: '阿布卡', start: '', end: '', color: '#704158',
    }
    expect(findPromptTextColorRanges('阿布卡看向高岩。阿布卡 says stop.', [keywordRule])).toEqual([
      { from: 0, to: 3, color: '#704158', ruleId: 'name' },
      { from: 8, to: 11, color: '#704158', ruleId: 'name' },
    ])
    expect(findPromptTextColorRanges('CUT and CUT.', [{ ...keywordRule, id: 'english', text: 'CUT' }])).toHaveLength(2)
  })

  it('supports the same quote as both range delimiters', () => {
    expect(findPromptTextColorRanges('他说"你好"，然后"再见"。', [{ ...rule, start: '"', end: '"' }])).toEqual([
      { from: 3, to: 6, color: '#245B78', ruleId: 'colon' },
      { from: 10, to: 13, color: '#245B78', ruleId: 'colon' },
    ])
  })

  it('supports surface scopes while keeping legacy rules global', () => {
    const generationOnly = { ...rule, scope: 'generation' as const }
    expect(findPromptTextColorRanges('人物：看向窗外。', [generationOnly], 'generation')).toHaveLength(1)
    expect(findPromptTextColorRanges('人物：看向窗外。', [generationOnly], 'creation')).toEqual([])
    expect(normalizePromptTextColorRules([{ id: 'legacy', kind: 'keyword', text: 'CUT', color: '#245B78' }])[0].scope).toBe('both')
  })

  it('supports case-insensitive whole-word matching', () => {
    const keywordRule: PromptTextColorRule = {
      ...rule,
      id: 'cut',
      kind: 'keyword',
      text: 'cut',
      caseSensitive: false,
      wholeWord: true,
    }
    expect(findPromptTextColorRanges('CUT cutaway cut.', [keywordRule]).map(({ from, to }) => ({ from, to }))).toEqual([
      { from: 0, to: 3 },
      { from: 12, to: 15 },
    ])
  })

  it('supports regular expressions and ignores invalid expressions', () => {
    const regexpRule: PromptTextColorRule = {
      ...rule,
      id: 'reference',
      kind: 'regexp',
      pattern: '@[\\p{L}]+',
    }
    expect(findPromptTextColorRanges('@场景 和 @Woman', [regexpRule])).toHaveLength(2)
    expect(findPromptTextColorRanges('@场景', [{ ...regexpRule, pattern: '[' }])).toEqual([])
  })

  it('uses priority to resolve overlapping colors deterministically', () => {
    const broad = { ...rule, id: 'broad', kind: 'keyword' as const, text: '阿布卡', color: '#245B78' }
    const specific = { ...broad, id: 'specific', text: '布卡', color: '#704158', priority: 10 }
    expect(findPromptTextColorRanges('阿布卡', [broad, specific])).toEqual([
      { from: 0, to: 1, color: '#245B78', ruleId: 'broad' },
      { from: 1, to: 3, color: '#704158', ruleId: 'specific' },
    ])
  })

  it('can include or exclude either range marker', () => {
    expect(findPromptTextColorRanges('他说“你好”。', [{ ...rule, start: '“', end: '”', includeStart: true, includeEnd: false }])).toEqual([
      { from: 2, to: 5, color: '#245B78', ruleId: 'colon' },
    ])
  })

  it('caches its DecorationSet for non-document transactions and refreshes changed text', () => {
    const keywordRule: PromptTextColorRule = { ...rule, kind: 'keyword', text: 'CUT' }
    setPromptTextColorRules([keywordRule])
    const schema = getSchema([StarterKit])
    const plugin = createPromptTextColorHighlightPlugin('generation')
    const state = EditorState.create({
      schema,
      doc: schema.node('doc', null, [schema.node('paragraph', null, [schema.text('CUT')])]),
      plugins: [plugin],
    })
    const originalDecorations = plugin.getState(state)
    expect(originalDecorations?.find()).toHaveLength(1)

    const unchanged = state.apply(state.tr.setMeta('unrelated', true))
    expect(plugin.getState(unchanged)).toBe(originalDecorations)

    const changed = unchanged.apply(unchanged.tr.insertText(' CUT', 4))
    expect(plugin.getState(changed)?.find()).toHaveLength(2)
  })
})
