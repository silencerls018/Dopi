import { afterEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { getSchema } from '@tiptap/core'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import StarterKit from '@tiptap/starter-kit'
import { videoTemplateV2Prompt } from '../../../electron/kanban/videoPromptTemplateV2Fixtures'
import { parseSwsPromptLayout } from '../../../electron/kanban/swsPromptLayout'
import { archivedPromptTextToContent, archivedPromptContentToText } from '../creation/archivedPromptEditorContent'
import { createVideoPromptHeadingHighlightPlugin, getVideoPromptHeadingTone, videoPromptHeadingHighlightPluginKey as key } from './videoPromptHeadingHighlight'
import { collectVideoPromptSections, readVideoPromptHeading } from './videoPromptSections'
import { videoPromptDocumentContent } from './videoPromptDocumentContent'
import { createVideoPromptSectionRule, defaultVideoPromptSectionRules, setVideoPromptSectionRules, videoPromptSectionEntries } from './videoPromptSectionPreference'

afterEach(() => setVideoPromptSectionRules(defaultVideoPromptSectionRules()))

const schema = getSchema([StarterKit])
const makeState = (text = videoTemplateV2Prompt()) => EditorState.create({
  schema, doc: schema.nodeFromJSON(archivedPromptTextToContent(text)), plugins: [createVideoPromptHeadingHighlightPlugin()],
})
const fold = (state: EditorState, from: number) => state.apply(state.tr.setMeta(key, { toggle: from }))

describe('video prompt heading highlighting', () => {
  it('folds the managed BOT template into four roots and three distinct shot fields', () => {
    const template = readFileSync('resources/film-crew-profiles-v2/profiles/cinematographer/skills/cinematography/references/prompt-template-body.md', 'utf8')
    const example = template.slice(template.indexOf('\n开场接戏\n') + 1).trim()
    expect(parseSwsPromptLayout(example)?.layoutVersion).toBe(5)
    const state = makeState(template), original = state.doc.toJSON()
    const sections = key.getState(state)!.sections
    const entries = videoPromptSectionEntries(defaultVideoPromptSectionRules('compact'))
      .filter(({ rule }) => !['prompt-section-scene-cut', 'prompt-section-source-frame'].includes(rule.id))
    expect(sections.map(section => [section.ruleId, section.level])).toEqual(entries.map(entry => [entry.rule.id, entry.level]))
    expect(sections.filter(section => section.level === 0).map(section => section.label)).toEqual(['开场接戏', '素材与声音规则', '逐镜拍摄', '收尾接戏'])
    const action = sections.find(section => section.label === '表演')!
    const camera = sections.find(section => section.label === '画面')!
    expect(action.end).toBe(camera.from)
    expect(key.getState(state)!.collapsed.has(camera.from)).toBe(true)
    expect(key.getState(state)!.collapsed.has(action.from)).toBe(false)
    expect(key.getState(fold(state, camera.from))!.collapsed.has(camera.from)).toBe(false)
    expect(state.doc.toJSON()).toEqual(original)
    expect(readVideoPromptHeading('- 首帧素材：已绑定')?.level).toBe(3)
    expect(readVideoPromptHeading('- 轴线基准 / 180-Degree Rule：沿街道')?.englishFrom).not.toBeNull()
  })

  it.each(['- 本段变化：无', '- 本段变化：\n林夏（实际位置：门内）\n  现场声：木门响。'])(
    'keeps the closing changes under a single fold in the canvas', changes => {
      const text = '开场接戏\n- 场景：门边。\n逐镜拍摄\n镜头01｜0–2秒\n- 表演：\n林夏收手。\n收尾接戏\n' + changes
      const state = makeState(text)
      const sections = key.getState(state)!.sections
      const close = sections.at(-1)!
      expect(close.label).toBe('收尾接戏')
      expect(close.end).toBe(state.doc.content.size)
      expect(sections.some(section => section.label === '本段变化')).toBe(false)
      expect(key.getState(state)!.collapsed.has(close.from)).toBe(true)
      const expanded = fold(state, close.from)
      expect(key.getState(expanded)!.collapsed.has(close.from)).toBe(false)
      expect(archivedPromptContentToText(expanded.doc.toJSON())).toBe(text)
    },
  )

  it('recognizes an archived space check without offering it in the current settings tree', () => {
    const archived = '- 空间衔接对照：'
    const defaults = defaultVideoPromptSectionRules()
    expect(defaults.some(rule => rule.title === '空间衔接对照')).toBe(false)
    expect(readVideoPromptHeading(archived, defaults)).toMatchObject({ruleId: 'prompt-section-spatial-continuity', level:3})
    const custom = createVideoPromptSectionRule('空间衔接对照', 'prompt-section-10')
    expect(readVideoPromptHeading(archived, [...defaults, custom])?.ruleId).toBe(custom.id)
  })

  it('matches the new setup title and both saved headings to the same folding rule', () => {
    for (const title of ['第一部分：本段设定', '第一部分：基础设定与本段起始状态', '第一部分：全场全局设定']) {
      expect(readVideoPromptHeading(title)).toMatchObject({ ruleId:'prompt-section-0', level:0, label:title })
    }
    expect(readVideoPromptHeading('3. 本段起始状态 / Initial World State')).toMatchObject({ ruleId:'prompt-section-6', level:1 })
  })

  it('folds the reorganized opening as one frame without consuming action or rewriting text', () => {
    const text = '镜头01 / Shot 01：人物近景\n- 起幅画面 / Opening Frame：\n  - 机位与角度：在门旁平视。\n  - 景别与构图：面部在画右。\n  - 空间层次 / Spatial Layers：\n    - 中间层 / Middle Ground：门旁的人物。\n  - 起始状态：人物已经站定。\n- 动作与表演 / Action & Performance：人物抬眼。\n- 运镜与焦点 / Camera Movement & Focus：\n  - 镜头类型：长焦\n  - 焦点调度：保持双眼清晰。\n- 落幅画面 / Ending Frame：\n  - 结束构图与状态：人物已经抬眼。'
    let state = makeState(text)
    const original = state.doc.toJSON()
    const sections = key.getState(state)!.sections
    const opening = sections.find(section => section.label.includes('Opening Frame'))!
    const action = sections.find(section => section.tone === 'action')!
    expect(opening.end).toBe(action.from)
    expect(sections.filter(section => section.tone === 'composition')).toHaveLength(1)
    expect(sections.find(section => section.label.includes('Ending Frame'))?.level).toBe(2)
    state = fold(state, opening.from)
    expect(key.getState(state)!.collapsed.has(opening.from)).toBe(true)
    expect(key.getState(state)!.collapsed.has(action.from)).toBe(false)
    expect(state.doc.toJSON()).toEqual(original)
  })
  it('opens every matching shot subsection with its saved default while keeping temporary overrides', () => {
    let rules = defaultVideoPromptSectionRules().map(rule => ({ ...rule, defaultCollapsed: rule.tone === 'lens' }))
    setVideoPromptSectionRules(rules)
    let state = makeState()
    const original = state.doc.toJSON()
    const lenses = key.getState(state)!.sections.filter(section => section.tone === 'lens')
    expect([...key.getState(state)!.collapsed]).toEqual(lenses.map(section => section.from))
    state = fold(state, lenses[0].from)
    rules = rules.map(rule => rule.tone === 'lens' ? { ...rule, color: '#123456' } : rule)
    setVideoPromptSectionRules(rules)
    state = state.apply(state.tr.setMeta(key, { refresh: true }))
    expect([...key.getState(state)!.collapsed]).toEqual([lenses[1].from])
    expect(state.doc.toJSON()).toEqual(original)
    state = state.apply(state.tr.insertText('说明', 1))
    expect([...key.getState(state)!.collapsed]).toEqual([lenses[1].from + 2])
    // Reopening/replacing a document reapplies defaults instead of leaking the previous view's override.
    state = state.apply(state.tr.replaceWith(0, state.doc.content.size, makeState().doc.content))
    expect([...key.getState(state)!.collapsed]).toEqual(lenses.map(section => section.from))
    expect([...key.getState(makeState())!.collapsed]).toEqual(lenses.map(section => section.from))
  })

  it('updates only changed fold defaults live, preserves nested defaults and moves a hidden caret to its heading', () => {
    let state = makeState()
    const original = state.doc.toJSON()
    const sections = key.getState(state)!.sections
    const lenses = sections.filter(section => section.tone === 'lens')
    const shot = sections.find(section => section.tone === 'shot')!
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, lenses[0].headingEnd + 1)))
    const rules = defaultVideoPromptSectionRules().map(rule => ({ ...rule, defaultCollapsed: ['lens', 'shot'].includes(rule.tone) }))
    setVideoPromptSectionRules(rules)
    state = state.applyTransaction(state.tr.setMeta(key, { refresh: true })).state
    expect(state.selection.from).toBe(shot.from + 1 + shot.labelTo)
    expect(lenses.every(section => key.getState(state)!.collapsed.has(section.from))).toBe(true)
    state = fold(state, shot.from)
    expect(lenses.every(section => key.getState(state)!.collapsed.has(section.from))).toBe(true)
    setVideoPromptSectionRules(rules.map(rule => rule.tone === 'lens' ? { ...rule, defaultCollapsed: false } : rule))
    state = state.applyTransaction(state.tr.setMeta(key, { refresh: true })).state
    expect(lenses.some(section => key.getState(state)!.collapsed.has(section.from))).toBe(false)
    expect(key.getState(state)!.collapsed.has(shot.from)).toBe(false)
    expect(state.doc.toJSON()).toEqual(original)
  })

  it('applies defaults to newly inserted headings and keeps loaded inline bodies folded without hiding the caret', () => {
    const rule = { ...createVideoPromptSectionRule('自定义细节'), defaultCollapsed: true }
    setVideoPromptSectionRules([rule])
    let state = makeState('自定义细节：第一段')
    expect([...key.getState(state)!.collapsed]).toEqual([0])
    const addition = makeState('自定义细节：第二段').doc.content
    state = state.applyTransaction(state.tr.insert(state.doc.content.size, addition)).state
    expect(key.getState(state)!.collapsed.size).toBe(2)
    state = fold(state, 0)
    const replacement = makeState('自定义细节：重新载入').doc.content
    const transaction = state.tr.replaceWith(0, state.doc.content.size, replacement)
    transaction.setSelection(TextSelection.create(transaction.doc, transaction.doc.content.size - 1))
    state = state.applyTransaction(transaction).state
    expect([...key.getState(state)!.collapsed]).toEqual([0])
    expect(state.selection.from).toBe(1 + rule.title.length)
    expect(state.doc.textContent).toBe('自定义细节：重新载入')
  })

  it('supports custom nested titles, literal punctuation and inline content', () => {
    const root = createVideoPromptSectionRule('视觉设计 / Visual design')
    const child = createVideoPromptSectionRule('色彩 [A+B]', root.id)
    const nested = createVideoPromptSectionRule('细节{n}', child.id)
    setVideoPromptSectionRules([root, child, nested])
    const state = makeState('视觉设计 / Visual design\n说明\n色彩 [A+B]：暖黄色\n细节01：高光\n色彩 [A+B]：蓝色')
    const sections = key.getState(state)!.sections
    expect(sections.map(section => section.level)).toEqual([0, 1, 2, 1])
    expect(sections[1].end).toBe(sections[3].from)
    expect(sections[2].end).toBe(sections[3].from)
    expect(readVideoPromptHeading('色彩 AAB')).toBeNull()
    expect(readVideoPromptHeading('这段提到色彩 [A+B]')).toBeNull()
    expect(readVideoPromptHeading('细节02：高光')?.ruleId).toBe(nested.id)
    const chineseSlash = createVideoPromptSectionRule('拟音/声画关系')
    expect(readVideoPromptHeading('拟音/声画关系：衣料声', [chineseSlash])?.englishFrom).toBeNull()
  })

  it('refreshes rules live and reveals removed or reparented folds without editing text', () => {
    let rules = defaultVideoPromptSectionRules()
    let state = makeState()
    const lens = key.getState(state)!.sections.find(section => section.tone === 'lens')!
    state = fold(state, lens.from)
    const original = state.doc.toJSON()
    rules = rules.map(rule => rule.id === lens.ruleId ? { ...rule, color: '#123456' } : rule)
    setVideoPromptSectionRules(rules)
    state = state.apply(state.tr.setMeta(key, { refresh: true }))
    expect(key.getState(state)!.sections.filter(section => section.ruleId === lens.ruleId).map(section => section.color)).toEqual(['#123456', '#123456'])
    expect(key.getState(state)!.collapsed.has(lens.from)).toBe(true)
    setVideoPromptSectionRules(rules.map(rule => rule.id === lens.ruleId ? { ...rule, parentId: null } : rule))
    state = state.apply(state.tr.setMeta(key, { refresh: true }))
    expect(key.getState(state)!.collapsed.size).toBe(0)
    state = fold(state, lens.from)
    setVideoPromptSectionRules(rules.filter(rule => rule.id !== lens.ruleId))
    state = state.apply(state.tr.setMeta(key, { refresh: true }))
    expect(key.getState(state)!.sections.some(section => section.ruleId === lens.ruleId)).toBe(false)
    expect(key.getState(state)!.collapsed.size).toBe(0)
    expect(state.doc.toJSON()).toEqual(original)
    setVideoPromptSectionRules([])
    state = state.apply(state.tr.setMeta(key, { refresh: true }))
    expect(key.getState(state)!.sections).toEqual([])
    expect(state.doc.toJSON()).toEqual(original)
  })
  it('does not color body text or retired heading formats', () => {
    expect(getVideoPromptHeadingTone('场景语境 / SCENE CONTEXT')).toBeNull()
    expect(getVideoPromptHeadingTone('剧情概述 / Scene Summary')).toBeNull()
    expect(getVideoPromptHeadingTone('场景语境：雨夜街道')).toBeNull()
    expect(getVideoPromptHeadingTone('【场景语境 / SCENE CONTEXT】')).toBeNull()
    expect(getVideoPromptHeadingTone('普通正文')).toBeNull()
  })

  it('recognizes all current fields with one stable color per category in both shots', () => {
    const sections = collectVideoPromptSections(makeState().doc)
    const fields = sections.filter(section => !['part', 'shot', 'custom'].includes(section.tone) && section.level <= 2)
    expect(new Set(fields.map(field => field.tone)).size).toBe(11)
    expect(fields.filter(field => field.level === 2).map(field => field.tone)).toEqual([
      'lens', 'camera', 'composition', 'action', 'detail', 'lighting',
      'lens', 'camera', 'composition', 'action', 'detail', 'lighting',
    ])
    expect(readVideoPromptHeading('## 3. 现场气氛与环境活动 / Atmosphere & Environmental Activity')?.tone).toBe('atmosphere')
    const inline = '- **动作与表演 / Action & Performance**：林夏抬眼。'
    const heading = readVideoPromptHeading(inline)!
    expect(inline.slice(heading.inlineBodyFrom!)).toBe('林夏抬眼。')
    expect(readVideoPromptHeading('这段文字提到焦段与焦点 / Lens & Focus')).toBeNull()
    expect(readVideoPromptHeading('- 镜头01：分镜摘要')).toBeNull()
    expect(sections.filter(section => ['prompt-section-lens-depth', 'prompt-section-focus'].includes(section.ruleId))).toHaveLength(4)
  })

  it('uses the actual parent for identically named children and supports arbitrary nesting', () => {
    const first = createVideoPromptSectionRule('画面')
    const second = createVideoPromptSectionRule('声音')
    const firstChild = { ...createVideoPromptSectionRule('备注', first.id), color: '#123456' }
    const secondChild = { ...createVideoPromptSectionRule('备注', second.id), color: '#abcdef' }
    const rules = [first, firstChild, second, secondChild]
    for (let index = 0; index < 7; index++) rules.push(createVideoPromptSectionRule(`细节${index}`, rules[rules.length - 1].id))
    setVideoPromptSectionRules(rules)
    const sections = collectVideoPromptSections(makeState('画面\n备注：暖光\n声音\n备注：安静\n' + rules.slice(4).map(rule => rule.title + '：内容').join('\n')).doc)
    expect(sections.filter(section => section.label === '备注').map(section => section.color)).toEqual(['#123456', '#abcdef'])
    expect(sections.at(-1)?.level).toBe(8)
  })

  it('folds nested sections without changing any saved text or JSON', () => {
    let state = makeState()
    const original = state.doc.toJSON()
    const sections = key.getState(state)!.sections
    const shot = sections.find(section => section.tone === 'shot')!
    const lens = sections.find(section => section.tone === 'lens')!
    const part = sections.filter(section => section.tone === 'part')[1]
    expect(shot.end).toBe(sections.filter(section => section.tone === 'shot')[1].from)
    state = fold(fold(fold(state, lens.from), shot.from), part.from)
    expect(state.doc.toJSON()).toEqual(original)
    expect(archivedPromptContentToText(state.doc.toJSON())).toBe(videoTemplateV2Prompt())
    state = fold(state, part.from)
    expect([...key.getState(state)!.collapsed]).toEqual([lens.from, shot.from])
    state = fold(state, shot.from)
    expect([...key.getState(state)!.collapsed]).toEqual([lens.from])
  })

  it('can fold a body on the same paragraph as its heading without coloring the body', () => {
    let state = makeState('- 动作与表演 / Action & Performance：林夏说：“别走。”\n- 灯光设计 / Lighting：\n柔光。')
    const section = key.getState(state)!.sections[0]
    state = fold(state, section.from)
    const decorations = key.getState(state)!.decorations.find()
    expect(decorations.some(decoration => decoration.from === section.from + 1 + section.inlineBodyFrom!
      && decoration.to === section.contentEnd)).toBe(true)
    expect(state.doc.textContent).toContain('林夏说：“别走。”')
  })

  it('maps collapsed sections through edits before them and clears them on document replacement', () => {
    let state = makeState()
    const shot = key.getState(state)!.sections.find(section => section.tone === 'shot')!
    state = fold(state, shot.from)
    state = state.apply(state.tr.insertText('补充', 1))
    expect([...key.getState(state)!.collapsed]).toEqual([shot.from + 2])
    const replacement = makeState('普通提示词').doc.content
    state = state.apply(state.tr.replaceWith(0, state.doc.content.size, replacement))
    expect(key.getState(state)!.collapsed.size).toBe(0)
    expect(key.getState(state)!.sections).toEqual([])
  })

  it('reveals a collapsed ancestor when keyboard or search selects its hidden text', () => {
    let state = makeState()
    const shot = key.getState(state)!.sections.find(section => section.tone === 'shot')!
    state = fold(state, shot.from)
    const result = state.applyTransaction(state.tr.setSelection(TextSelection.create(state.doc, shot.headingEnd + 1)))
    expect(key.getState(result.state)!.collapsed.size).toBe(0)
    expect(result.state.doc.eq(state.doc)).toBe(true)
  })

  it('renders exported Markdown prompt fences as sections without changing text or ordinary code', () => {
    const prompt = videoTemplateV2Prompt()
    const ordinary = { type: 'codeBlock', content: [{ type: 'text', text: 'const answer = 42' }] }
    const doc = { type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: prompt }] }, ordinary] }
    const displayed = videoPromptDocumentContent(doc)
    expect(doc.content[0].type).toBe('codeBlock')
    expect(displayed.content?.at(-1)).toBe(ordinary)
    expect(archivedPromptContentToText({ type: 'doc', content: displayed.content?.slice(0, -1) })).toBe(prompt)
    const sections = collectVideoPromptSections(schema.nodeFromJSON(displayed))
    expect(sections.filter(section => section.tone === 'shot')).toHaveLength(2)
    expect(sections.at(-1)!.end).toBe(schema.nodeFromJSON(displayed).content.size - schema.nodeFromJSON(ordinary).nodeSize)
  })
})
