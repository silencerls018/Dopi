import type { JSONContent } from '@tiptap/core'
import { describe, expect, it } from 'vitest'
import { normalizeWorkbenchContentJson } from '../workbenchTypes'
import { parseScriptScenes } from './scriptOutline'
import { extractScriptNodeText, readScriptSceneContent, replaceScriptSceneContent } from './scriptDocumentContent'

const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const text = (value: string, mark?: string): JSONContent => ({ type: 'text', text: value, ...(mark ? { marks: [{ type: mark }] } : {}) })
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })
const fixture = () => doc(
  paragraph(), paragraph(text('前言', 'italic')),
  { type: 'heading', attrs: { level: 3 }, content: [text('1-1 日 外 城墙', 'bold')] },
  paragraph(text('旁白', 'bold'), text('（OV）：奋勇抗敌，浴血奋战——')),
  paragraph(), paragraph(text('▲五张脸，一张一张切过去。')),
  { type: 'heading', attrs: { level: 3 }, content: [text('1-2 夜 内 房间')] },
  { type: 'blockquote', content: [paragraph(text('保留第二场', 'italic'))] },
  { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('保留列表', 'bold'))] }] },
)
const scenes = (content: JSONContent) => parseScriptScenes(extractScriptNodeText(content).trim())

describe('rich-text scene projection', () => {
  it('preserves bold runs, blank paragraphs and headings on scene selection', () => {
    const source = fixture()
    const before = JSON.stringify(source)
    const selected = readScriptSceneContent(source, scenes(source)[0])
    expect(selected.content).toEqual(source.content!.slice(2, 6))
    expect(extractScriptNodeText(selected)).toBe('1-1 日 外 城墙\n旁白（OV）：奋勇抗敌，浴血奋战——\n\n▲五张脸，一张一张切过去。')
    expect(JSON.stringify(source)).toBe(before)
    expect(replaceScriptSceneContent(source, scenes(source)[0], selected)).toEqual(normalizeWorkbenchContentJson(source))
  })
  it('edits only the selected scene, preserving formatting in the rest of the document', () => {
    const source = fixture()
    const selected = readScriptSceneContent(source, scenes(source)[0])
    selected.content = [...selected.content!, paragraph(text('新增台词', 'bold'))]
    const updated = replaceScriptSceneContent(source, scenes(source)[0], selected)
    expect(updated.content!.slice(0, 2)).toEqual(source.content!.slice(0, 2))
    expect(updated.content!.slice(-3)).toEqual(source.content!.slice(-3))
    expect(readScriptSceneContent(updated, scenes(updated)[0])).toEqual(selected)
    expect(scenes(updated)).toHaveLength(2)
  })
  it('keeps hard breaks and marks when multiple scenes share one pasted paragraph', () => {
    const source = doc(paragraph(text('1-1 日 外 城墙'), { type: 'hardBreak' }, text('旁白', 'bold'), text('：台词'), { type: 'hardBreak' }, text('1-2 夜 内 房间'), { type: 'hardBreak' }, text('后续内容', 'italic')))
    const [first, second] = scenes(source)
    expect(extractScriptNodeText(readScriptSceneContent(source, first))).toBe('1-1 日 外 城墙\n旁白：台词')
    expect(readScriptSceneContent(source, second).content![0].content).toEqual([text('1-2 夜 内 房间'), { type: 'hardBreak' }, text('后续内容', 'italic')])
    const selected = readScriptSceneContent(source, first)
    expect(replaceScriptSceneContent(source, first, selected)).toEqual(source)
    selected.content![0].content!.push(text('修改', 'bold'))
    const updated = replaceScriptSceneContent(source, first, selected)
    expect(extractScriptNodeText(updated)).toBe('1-1 日 外 城墙\n旁白：台词修改\n1-2 夜 内 房间\n后续内容')
    expect(readScriptSceneContent(updated, scenes(updated)[1]).content![0].content!.at(-1)).toEqual(text('后续内容', 'italic'))
  })
  it('preserves nested list/quote structure and does not fabricate missing scenes', () => {
    const source = doc({ type: 'blockquote', content: [paragraph(text('1-1 日 外 城墙')), paragraph(text('台词', 'bold')), paragraph(text('1-2 夜 内 房间')), paragraph(text('后文'))] })
    const first = scenes(source)[0]
    const selected = readScriptSceneContent(source, first)
    expect(selected.content![0].type).toBe('blockquote')
    expect(selected.content![0].content).toHaveLength(2)
    expect(replaceScriptSceneContent(source, { ...first, id: 'missing' }, doc(paragraph(text('不应写入'))))).toEqual(source)
  })
})
