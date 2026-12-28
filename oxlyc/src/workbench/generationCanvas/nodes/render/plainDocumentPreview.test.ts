import { describe, expect, it } from 'vitest'
import { defaultVideoPromptSectionRules } from '../../../common/videoPromptSectionPreference'
import { plainDocumentPreview } from './plainDocumentPreview'

const rules = defaultVideoPromptSectionRules()
const text = (value: string) => ({ type: 'text', text: value })
const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content })

describe('plainDocumentPreview', () => {
  it('keeps whitespace, empty paragraphs and literal markup intact', () => {
    expect(plainDocumentPreview(undefined, rules)).toEqual([''])
    expect(plainDocumentPreview({ type: 'doc', content: [
      paragraph(text('  Hello '), text(' <b>world</b>  ')), { type: 'paragraph' }, paragraph(text('正文')),
    ] }, rules)).toEqual(['  Hello  <b>world</b>  ', '', '正文'])
  })

  it.each([
    { type: 'heading', content: [text('Title')] },
    { type: 'codeBlock', content: [text('example')] },
    { type: 'paragraph', attrs: { align: 'right' } },
    paragraph({ ...text('bold'), marks: [{ type: 'bold' }] }),
    paragraph({ type: 'hardBreak' }),
    paragraph({ type: 'image', attrs: { src: 'asset' } }),
    paragraph(text(rules[0].title)),
  ])('leaves $type to the editor when plain text is insufficient', (block) => {
    expect(plainDocumentPreview({ type: 'doc', content: [paragraph(text('Body')), block] }, rules)).toBeNull()
  })

  it('respects custom foldable prompt titles split across runs', () => {
    const doc = { type: 'doc' as const, content: [paragraph(text('**分'), text('镜 3**：台词'))] }
    expect(plainDocumentPreview(doc, rules)).toEqual(['**分镜 3**：台词'])
    expect(plainDocumentPreview(doc, [{ ...rules[0], title: '分镜 {n}' }])).toBeNull()
  })
})
