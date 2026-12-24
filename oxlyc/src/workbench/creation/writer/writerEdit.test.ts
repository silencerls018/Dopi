import { describe, expect, it } from 'vitest'
import { getSchema, type Editor } from '@tiptap/core'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { history, undo } from '@tiptap/pm/history'
import StarterKit from '@tiptap/starter-kit'
import { applyWriterEdit, canApplyWriterEdit, captureWriterRange, captureWriterTarget, registerWriterEditor, selectedPassage, writerTransaction } from './writerEdit'

const schema = getSchema([StarterKit])
const make = () => EditorState.create({ schema, plugins: [history()], doc: schema.nodeFromJSON({
  type: 'doc', content: [
    { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '1-1 机库' }] },
    { type: 'paragraph', content: [{ type: 'text', text: '  林夏停下。  ', marks: [{ type: 'bold' }] },
      { type: 'hardBreak' }, { type: 'text', text: '她抬头。' }] },
  ],
}) })
const original = '1-1 机库\n  林夏停下。  \n她抬头。'
const candidate = '1-1 机库\n林夏顿住脚步。\n她仰起脸。'
describe('writer edit transactions', () => {
  it('retains marks, indentation, headings and hard breaks, as one undoable change', () => {
    let state = make()
    const before = state.doc
    const target = captureWriterRange(state, false, original)!
    state = state.apply(writerTransaction(state, target, candidate, false)!)
    const para = state.doc.lastChild!
    expect(para.firstChild!.marks[0].type.name).toBe('bold')
    expect(para.firstChild!.text).toBe('  林夏顿住脚步。  ')
    expect(para.child(1).type.name).toBe('hardBreak')
    expect(para.child(2).text).toBe('她仰起脸。')
    expect(undo(state, tr => { state = state.apply(tr) })).toBe(true)
    expect(state.doc.eq(before)).toBe(true)
  })
  it('targets the original range even after the cursor moves and refuses a changed document', () => {
    let state = make()
    const start = state.doc.firstChild!.nodeSize + 5
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, start, start + 2)))
    const target = captureWriterRange(state, true, '停下')!
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 2)))
    expect(writerTransaction(state, target, '顿住', false)?.doc.lastChild!.firstChild!.text).toBe('  林夏顿住。  ')
    expect(writerTransaction(state, target, '后来', true)).toBeNull()
    state = state.apply(state.tr.insertText('X', 1))
    expect(writerTransaction(state, target, '顿住', false)).toBeNull()
  })
  it('leaves structural differences for manual copying and never appends to another editor', () => {
    const state = make()
    const target = captureWriterRange(state, false, original)!
    expect(captureWriterRange(state, false, 'wrong source')).toBeNull()
    expect(writerTransaction(state, target, '1-1 机库\n少了一段。', false)).toBeNull()
    expect(writerTransaction(state, target, candidate.replace('1-1', '1-2'), false)).toBeNull()
    expect(writerTransaction(state, target, '灯亮了。', true)?.doc.lastChild!.textContent).toBe('灯亮了。')
    const other = registerWriterEditor({ state: make(), view: {}, isEditable: true } as Editor)
    expect(applyWriterEdit(target, '灯亮了。', true)).toBeNull()
    other()
  })
  it('keeps hard breaks in the source and protects unformatted scene headings', () => {
    const state = make()
    const start = state.doc.firstChild!.nodeSize + 1
    const selection = TextSelection.create(state.doc, start, state.doc.content.size - 1)
    const cleanup = registerWriterEditor({ state: state.apply(state.tr.setSelection(selection)) } as Editor)
    expect(selectedPassage('林夏停下。  她抬头。')).toBe('林夏停下。  \n她抬头。')
    cleanup()
    const plain = EditorState.create({ schema, doc: schema.node('doc', {}, [
      schema.node('paragraph', {}, schema.text('1-1 机库')),
    ]) })
    const target = captureWriterRange(plain, false, '1-1 机库')!
    expect(writerTransaction(plain, target, '1-2 塔台', false)).toBeNull()
    expect(writerTransaction(plain, target, '1-2 塔台', true)).toBeNull()
  })
  it('checks the whole slate before editing a partial selection, even after a hard break', () => {
    for (const [before, after] of [['1-1 机库', '2'], ['1-X 机库', '2']]) {
      let state = EditorState.create({ schema, doc: schema.node('doc', {}, [
        schema.node('paragraph', {}, [schema.text('停下。'), schema.node('hardBreak'), schema.text(before)]),
      ]) })
      state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 7, 8)))
      const target = captureWriterRange(state, true, before[2])!
      expect(writerTransaction(state, target, after, false)).toBeNull()
    }
  })
  it('retains exact partial selection boundaries across multiple styled paragraphs', () => {
    let state = EditorState.create({ schema, doc: schema.node('doc', {}, [
      schema.node('paragraph', {}, [schema.text('前文'), schema.text('甲乙', [schema.mark('italic')])]),
      schema.node('paragraph', {}, [schema.text('丙丁', [schema.mark('bold')]), schema.text('尾声')]),
    ]) })
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 4, 8)))
    const target = captureWriterRange(state, true, '乙\n丙')!
    const result = writerTransaction(state, target, '转身\n离去', false)!.doc
    expect(result.textBetween(0, result.content.size, '\n')).toBe('前文甲转身\n离去丁尾声')
    expect(result.firstChild!.lastChild!.marks[0].type.name).toBe('italic')
    expect(result.lastChild!.firstChild!.marks[0].type.name).toBe('bold')
  })
  it('uses a single reversible step for a long manuscript', () => {
    const state = EditorState.create({ schema, plugins: [history()], doc: schema.node('doc', {},
      Array.from({length: 2500}, () => schema.node('paragraph', {}, schema.text('他停住了脚步。')))) })
    const source = state.doc.textBetween(0, state.doc.content.size, '\n')
    const target = captureWriterRange(state, false, source)!
    const tr = writerTransaction(state, target, source.replaceAll('停住','停下'), false)!
    expect(tr.steps).toHaveLength(1)
    const changed = state.apply(tr)
    expect(changed.doc.child(1301).textContent).toBe('他停下了脚步。')
    expect(undo(changed, reverse => expect(reverse.doc.eq(state.doc)).toBe(true))).toBe(true)
  })
  it('isolates editor sessions even when the new editor reuses the exact document instance', () => {
    const state = make()
    const editor = { state, isEditable: true, view: {} } as Editor
    const leave = registerWriterEditor(editor)
    const old = captureWriterTarget(false, original)
    expect(canApplyWriterEdit(old, candidate, false)).toBe(true)
    const leaveNew = registerWriterEditor(editor)
    leave()
    expect(canApplyWriterEdit(old, candidate, false)).toBe(false)
    expect(applyWriterEdit(old, candidate, false)).toBeNull()
    expect(canApplyWriterEdit(captureWriterTarget(false, original), candidate, false)).toBe(true)
    leaveNew()
  })
})
