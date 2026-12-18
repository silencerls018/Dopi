import { describe, expect, it } from 'vitest'
import type { CanvasQueuedMessage } from '../../../../electron/shared/canvasAssistantQueue'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { codexTurnSelection, queuedInputError } from './canvasSteerSelection'

const node: GenerationCanvasNode = {
  id: 'scene', kind: 'text', title: '文本', position: { x: 0, y: 0 },
  contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '俯拍' }] }] },
}
const other = { ...node, id: 'other' }
const row: CanvasQueuedMessage = {
  id: 'followup', canvasId: 'c', state: 'queued', createdAt: 1, text: '那个俯拍构图改成双人近景',
  pinnedNodeId: node.id, selectedNodeIds: [node.id],
}
const file = { id: 'file', url: 'oxlyc-local://asset/p/script.txt', fileName: 'script.txt',
  contentType: 'text/plain', kind: 'file' as const, source: { projectId: 'p', canvasId: 'c', nodeId: node.id } }
const selection = codexTurnSelection([node, other], [node.id], node, [])

describe('Codex queued canvas input', () => {
  it('reuses a single unchanged node, independently of card layout and wire presentation', () => {
    expect(queuedInputError(row, selection, node)).toBeUndefined()
    expect(queuedInputError({ ...row, pinnedWireSide: 'right' }, selection, { ...node, position: { x: 2, y: 3 } })).toBeUndefined()
    expect(queuedInputError(row, codexTurnSelection([node], [node.id], undefined, []), node)).toBeUndefined()
  })

  it('does not introduce a new target, even with the same title or conflicting saved selection', () => {
    expect(queuedInputError(row, codexTurnSelection([node], [], undefined, []), node)).toBeTruthy()
    expect(queuedInputError({ ...row, pinnedNodeId: other.id }, selection, node)).toBeTruthy()
    expect(queuedInputError({ ...row, selectedNodeIds: [other.id] }, selection, node)).toBeTruthy()
    expect(queuedInputError({ ...row, pinnedNodeId: undefined, selectedNodeIds: [other.id] }, selection, node)).toBeTruthy()
    expect(queuedInputError(row, codexTurnSelection([node, other], [node.id, other.id], undefined, []))).toBeTruthy()
  })

  it('does not steer a changed or removed node, even if its ID still matches', () => {
    expect(queuedInputError(row, selection, { ...node, contentJson: { type: 'doc', content: [] } })).toBeTruthy()
    expect(queuedInputError(row, selection, { ...node, prompt: '新提示词' })).toBeTruthy()
    expect(queuedInputError(row, selection, { ...node, locked: true })).toBeTruthy()
    expect(queuedInputError(row, selection, undefined)).toBeTruthy()
  })

  it('allows only a script whose original file already reached this turn', () => {
    const script = { ...node, meta: { source: 'script-file', scriptUrl: file.url } }
    const original = codexTurnSelection([script], [], script, [file])
    expect(queuedInputError(row, original, script)).toBeUndefined()
    expect(queuedInputError(row, codexTurnSelection([script], [], script, []), script)).toBeTruthy()
    expect(queuedInputError(row, codexTurnSelection([script], [script.id], undefined, []), script)).toBeTruthy()
    expect(queuedInputError(row, original, { ...script, meta: { ...script.meta, scriptUrl: 'new' } })).toBeTruthy()
  })

  it('keeps files, skills and shortcut instructions for a full send', () => {
    expect(queuedInputError({ ...row, attachments: [file] }, selection, node)).toMatch(/附件/)
    expect(queuedInputError({ ...row, nativeSkill: { id: 'a', name: 'a' } }, selection, node)).toMatch(/Skill/)
    expect(queuedInputError({ ...row, attachmentAction: 'videoNodes' }, selection, node)).toMatch(/快捷操作/)
  })

  it('leaves unpinned text available and keeps the pin guard without a live Codex selection', () => {
    const plain = { ...row, pinnedNodeId: undefined, selectedNodeIds: [] }
    expect(queuedInputError(plain, selection)).toBeUndefined()
    expect(queuedInputError(plain)).toBeUndefined()
    expect(queuedInputError(row)).toBeTruthy()
  })
})
