import { describe, expect, it } from 'vitest'
import { candidateImage, commitCandidateChoices, setCandidateChoice } from './candidateReviewDraft'
import type { LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'

const library = importDramaMasterTable({
  meta: { title: '夜班车' }, roles: [], rows: [], scene_index: [{ sc: '01', scname: '候车室' }],
  assets: { 人物资产: [], 场景资产: [['候车室', '01', '冷色车站']], 道具资产: [['圆钟', '01', '挂钟特写']] },
})
const [first, second] = library.assets.map(asset => asset.id)
const image = (key: string) => ({ projectId: 'p', mediaKey: key, url: 'oxlyc-local://media/' + key, name: key })
function fixture(): LibraryDocument {
  return { version: 1, library, layout: {}, generation: Object.fromEntries([first, second].map(id => [
    id, { status: 'review', history: [image('a'), image('b')] },
  ])) }
}
describe('candidate review drafts', () => {
  it('restores choices from the saved project document and commits only the visible scope', () => {
    const firstChoice = { key: 'a' }
    const a = setCandidateChoice(fixture(), 'p', first, undefined, firstChoice)
    const b = setCandidateChoice(a, 'p', second, undefined, { key: 'b' })
    const restored: LibraryDocument = JSON.parse(JSON.stringify(b))
    expect(restored.generation[first].selected).toBeUndefined()
    const saved = commitCandidateChoices(restored, 'p', { [first]: firstChoice })
    expect(saved.generation[first].selected?.mediaKey).toBe('a')
    expect(saved.generation[second].selected).toBeUndefined()
    expect(saved.candidateReviewChoices).toEqual({ [second]: { key: 'b' } })
    expect(setCandidateChoice(saved, 'p', second, { key: 'b' }).candidateReviewChoices).toEqual({})
  })
  it('does not overwrite another review or commit a stale selection', () => {
    const doc = setCandidateChoice(fixture(), 'p', first, undefined, { key: 'a' })
    const changed = setCandidateChoice(doc, 'p', first, { key: 'a' }, { key: 'b' })
    expect(() => setCandidateChoice(changed, 'p', first, { key: 'a' })).toThrow('选图已更新')
    expect(() => commitCandidateChoices(changed, 'p', { [first]: { key: 'a' } })).toThrow('选图已更新')
    changed.generation[first].selected = image('other')
    expect(candidateImage(changed, 'p', first, { key: 'b' })).toBeUndefined()
    expect(() => commitCandidateChoices(changed, 'p', { [first]: { key: 'b' } })).toThrow('定稿已变化')
    expect(changed.generation[first].selected.mediaKey).toBe('other')
  })
  it('rejects a removed candidate, temporary job state or foreign project', () => {
    const doc = fixture()
    expect(() => setCandidateChoice(doc, 'p', first, undefined, { key: 'missing' })).toThrow()
    expect(() => setCandidateChoice(doc, 'another', first, undefined, { key: 'b' })).toThrow()
    doc.generation[first].status = 'running'
    expect(candidateImage(doc, 'p', first, { key: 'b' })).toBeUndefined()
  })
})
