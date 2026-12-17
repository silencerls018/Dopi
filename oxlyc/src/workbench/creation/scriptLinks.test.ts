import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { findPassage, indexScript, readPassage, samePassage } from './scriptLinks'
import { normalizeWorkbenchDocument } from '../workbenchTypes'
import { scriptTextToTiptapContent } from './scriptOutline'

const schema = getSchema([StarterKit])
const script = (text: string) => schema.nodeFromJSON({ type: 'doc', content: scriptTextToTiptapContent(text) })
function link(text: string, selection: string) {
  const doc = script(text)
  const spans = indexScript(doc).spans
  const match = [...spans].reverse().find(span => text.slice(span.start, span.start + span.length).includes(selection))!
  const from = match.pos + text.indexOf(selection, match.start) - match.start
  return readPassage(doc, from, from + selection.length)!
}

describe('script passage persistence and navigation', () => {
  it('locates a repeated line in its own scene after an earlier scene is inserted', () => {
    const text = '1-1 海边\n不回头。\n1-2 港口\n不回头。'
    const passage = link(text, '不回头。')
    expect(passage.sceneCode).toBe('1-2')
    const expanded = script('1-0 清晨\n太阳初升。\n' + text)
    expect(findPassage(expanded, passage)?.from).toBe(indexScript(expanded).spans.at(-1)?.pos)
    expect(findPassage(script('1-2 港口\n她说，不回头。'), passage)).not.toBeNull()
    expect(findPassage(script('1-2 港口\n不回头。\n不回头。'), passage)).toBeNull()
    expect(findPassage(script('1-1 海边\n不回头。'), passage)).toBeNull()
  })
  it('never retargets to the remaining copy of a repeated line after a rewrite', () => {
    const repeated = link('不回头。\n不回头。', '不回头。')
    expect(findPassage(script('不回头。'), repeated)).toBeNull()
    expect(samePassage(link('港口\n她抬头', '她抬头'), link('清晨的港口\n她抬头', '她抬头'))).toBe(true)
  })
  it('keeps rich text offsets across marks, hard breaks and paragraph boundaries', () => {
    const doc = schema.nodeFromJSON({ type:'doc', content: [
      {type:'paragraph',content:[{ type:'text',text:'雨' },{ type:'text',text:'停了',marks:[{type:'bold'}] },{type:'hardBreak'},{type:'text',text:'她起身。'}]},
      {type:'paragraph',content:[{type:'text',text:'远处，船离港。'}]},
    ] })
    const end = indexScript(doc).spans.at(-1)!.pos + 2
    const passage = readPassage(doc, 2, end)!
    expect(passage.text).toBe('停了\n她起身。\n远处')
    expect(findPassage(doc, passage)).toEqual({ from:2, to:end })
  })
  it('keeps old documents readable and ignores individual malformed links', () => {
    const row = { ...link('一线天光', '天光'), canvasId:'a', nodeId:'b' }
    const old = { title:'稿', contentJson:script('一线天光').toJSON(), version:1, updatedAt:1 }
    expect(normalizeWorkbenchDocument(old)).toEqual(old)
    expect(normalizeWorkbenchDocument({ ...old, canvasLinks:[null, {}, row] }).canvasLinks).toEqual([row])
  })
})
