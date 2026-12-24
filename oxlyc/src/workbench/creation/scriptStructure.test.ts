import { describe, expect, it } from 'vitest'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { extractScriptNodeText, readScriptSceneContent } from './scriptDocumentContent'
import { normalizeWorkbenchDocument, type WorkbenchDocument } from '../workbenchTypes'
import { findPassage, indexScript, readPassage } from './scriptLinks'
import { scriptTextToTiptapContent } from './scriptOutline'
import { addReviewedSceneBreaks, parseDocumentScenes, setSceneBoundary, withEditedScript } from './scriptStructure'

const schema = getSchema([StarterKit])
const content = (text: string) => ({ type: 'doc', content: scriptTextToTiptapContent(text) })
const script = (text: string): WorkbenchDocument => ({ version: 1, contentJson: content(text), title: '稿', updatedAt: 1 })
function linkLast(doc: WorkbenchDocument) {
  const source = schema.nodeFromJSON(doc.contentJson)
  const last = indexScript(source).spans.at(-1)!
  const passage = readPassage(source, last.pos, last.pos + last.length, undefined, doc.sceneBreaks)!
  return { ...doc, canvasLinks: [{ ...passage, nodeId: 'n', canvasId: 'c' }] }
}

describe('saved screenplay corrections', () => {
  it('preserves leading lines, marks and unchanged manuscript text through split, reload and merge', () => {
    const original = '\n\n她停在原地。\n1.5 秒后，铃声响了。\n她终于推门。'
    const doc = script(original)
    const node = schema.nodeFromJSON(doc.contentJson)
    doc.contentJson = node.toJSON()
    const last = (doc.contentJson as { content: { content: { marks: unknown[] }[] }[] }).content.at(-1)!
    last.content[0].marks = [{ type: 'bold' }]
    const edited = setSceneBoundary(doc, 1, 'split')
    const restored = normalizeWorkbenchDocument(JSON.parse(JSON.stringify(edited)))
    const scenes = parseDocumentScenes(restored)
    expect(scenes.map(item => item.startLine)).toEqual([0, 1])
    const slice = readScriptSceneContent(restored.contentJson, scenes[1], restored.sceneBreaks)
    expect(extractScriptNodeText(slice)).toEqual('1.5 秒后，铃声响了。\n她终于推门。')
    expect(slice.content?.at(-1)?.content?.[0]?.marks?.[0]?.type).toBe('bold')
    const merged = setSceneBoundary(restored, 1, 'merge')
    expect(parseDocumentScenes(merged)).toHaveLength(0)
    expect(extractScriptNodeText(merged.contentJson)).toEqual(original)
  })
  it('follows an insertion above, retains an edited boundary and drops a deleted one', () => {
    const doc = setSceneBoundary(script('第一句话。\n第二句话。\n第三句话。'), 1, 'split')
    const added = withEditedScript(doc, content('开场。\n第一句话。\n第二句话。\n第三句话。'))
    expect(parseDocumentScenes(added)[1].startLine).toBe(2)
    const changed = withEditedScript(added, content('开场。\n第一句话。\n这句改了。\n第三句话。'))
    expect(parseDocumentScenes(changed)[1].startLine).toBe(2)
    expect(parseDocumentScenes(withEditedScript(changed, content('开场。\n第一句话。\n第三句话。')))).toEqual([])
  })
  it('retains existing manual cuts through multi-paragraph rewrites and verified suggestions', () => {
    const first = setSceneBoundary(script('开门。\n他回头。\n钟声响起。\n人群散去。'), 1, 'split')
    const next = withEditedScript(first, content('进来。\n他回头。\n钟声响起。\n人群退到门外。'))
    expect(parseDocumentScenes(next).map(scene => scene.startLine)).toEqual([0, 1])
    const reviewed = addReviewedSceneBreaks(next, [1, 2, 2, 3, 0, 39])
    expect(reviewed.contentJson).toBe(next.contentJson)
    expect(parseDocumentScenes(reviewed).map(scene => scene.startLine)).toEqual([0, 1, 2, 3])
  })
  it('keeps a link on its original copy of repeated dialogue across renumbering and merging', () => {
    const doc = linkLast(script('\n夜 内 门厅\n等等！\n她转过身。\n日 内 教室\n等等！'))
    const split = setSceneBoundary(doc, 2, 'split')
    expect(doc.canvasLinks[0].sceneCode).toBe('1-2')
    expect(split.canvasLinks![0].sceneCode).toBe('1-3')
    const merged = setSceneBoundary(setSceneBoundary(split, 2, 'merge'), 3, 'merge')
    const link = merged.canvasLinks![0]
    expect(link).toMatchObject({ sceneCode: '1-1', unique: false, nodeId: 'n' })
    const view = schema.nodeFromJSON(readScriptSceneContent(merged.contentJson, parseDocumentScenes(merged)[0], merged.sceneBreaks))
    expect(findPassage(view, link, '1-1')?.from).toBe(indexScript(view).spans.at(-1)!.pos)
  })
  it('keeps the original node but refuses to select a different occurrence after the source is removed', () => {
    const doc = linkLast(script('夜 内 门厅\n等等！\n日 内 教室\n等等！'))
    const inserted = withEditedScript(doc, content('日 外 广场\n走吧！\n夜 内 门厅\n等等！\n日 内 教室\n等等！'))
    expect(inserted.canvasLinks![0].sceneCode).toBe('1-3')
    const deleted = withEditedScript(inserted, content('日 外 广场\n走吧！\n夜 内 门厅\n等等！'))
    expect(deleted.canvasLinks![0]).toMatchObject({ sceneCode: '', unique: false, nodeId: 'n' })
    expect(findPassage(schema.nodeFromJSON(deleted.contentJson), deleted.canvasLinks![0])).toBeNull()
  })
  it('keeps a passage spanning a new boundary in full-document view', () => {
    const doc = script('1-1 夜 荒野\n她走来。\n他驻足。')
    const view = schema.nodeFromJSON(doc.contentJson)
    const spans = indexScript(view).spans
    const passage = readPassage(view, spans[1].pos, spans[2].pos + spans[2].length)!
    doc.canvasLinks = [{ ...passage, nodeId: 'one', canvasId: 'canvas' }]
    const link = setSceneBoundary(doc, 2, 'split').canvasLinks![0]
    expect(link.sceneCode).toBe('')
    expect(findPassage(view, link)).toEqual({ from: spans[1].pos, to: spans[2].pos + spans[2].length })
  })
})
