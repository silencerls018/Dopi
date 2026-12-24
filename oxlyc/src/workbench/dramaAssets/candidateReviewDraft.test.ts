import { describe, expect, it, vi } from 'vitest'
import { candidateImage, clearProvisionalChoice, commitCandidateChoices, dramaCandidateRemovalIssue, removeDramaCandidate, setCandidateChoice, unavailableCandidate } from './candidateReviewDraft'
import { PREVIEW_SOURCE_UNAVAILABLE } from '../../../electron/media/previewCacheContract'
import { effectiveDramaImage } from '../../../electron/shared/drama/imageVersions'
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
  it('releases a legacy video override without losing images, reordering candidates or clearing a newer choice', () => {
    const doc = fixture(), [a, b] = doc.generation[first].history
    const provisional = image('legacy')
    doc.generation[first] = { status: 'ready', history: [a, b], selected: a, provisional }
    const released = clearProvisionalChoice(doc, 'p', first, provisional)
    expect(effectiveDramaImage(released.generation[first])).toEqual(a)
    expect(released.generation[first].history).toEqual([provisional, a, b])
    expect(released.generation[first].provisional).toBeUndefined()
    expect(released.generation[second]).toBe(doc.generation[second])
    expect(doc.generation[first].provisional).toBe(provisional)
    doc.generation[first].provisional = b
    expect(() => clearProvisionalChoice(doc, 'p', first, provisional)).toThrow('已变化')
    expect(() => clearProvisionalChoice(doc, 'other', first, b)).toThrow('已变化')
    expect(clearProvisionalChoice(doc, 'p', first, b).generation[first].history).toEqual([a, b])
    doc.generation[first].status = 'running'
    expect(() => clearProvisionalChoice(doc, 'p', first, b)).toThrow('生成任务')
  })
  it('can approve a legacy temporary version absent from history and retire its temporary flag at save', () => {
    const doc = fixture(), provisional = image('legacy')
    doc.generation[first].provisional = provisional
    const choice = { key: provisional.mediaKey }
    const staged = setCandidateChoice(doc, 'p', first, undefined, choice)
    expect(staged.generation[first].provisional).toBe(provisional)
    const saved = commitCandidateChoices(staged, 'p', { [first]: choice })
    expect(saved.generation[first].selected).toEqual(provisional)
    expect(saved.generation[first].provisional).toBeUndefined()
    expect(saved.generation[first].history).toEqual([provisional, ...doc.generation[first].history])
  })
  it('keeps a temporary-only image available for review when restoring an old backup', () => {
    const doc = fixture(), provisional = image('only')
    doc.generation[first] = { status: 'idle', history: [], provisional }
    const cleared = clearProvisionalChoice(doc, 'p', first, provisional)
    expect(cleared.generation[first]).toMatchObject({ status: 'review', history: [provisional] })
    expect(effectiveDramaImage(cleared.generation[first])).toBeUndefined()
  })
  it('rechecks only the staged originals and distinguishes unavailable files from uncached previews', async () => {
    const doc = fixture()
    const local = (letter: string) => {
      const key = '.oxlyc/drama-media/' + letter.repeat(64) + '.png'
      return { ...image(key), url: 'oxlyc-local://asset/p/' + key }
    }
    const a = local('a'), b = local('b')
    doc.generation[first].history = [a, local('c')]
    doc.generation[second].history = [local('d'), b]
    const choices = { [first]: { key: a.mediaKey }, [second]: { key: b.mediaKey } }
    const before = structuredClone(doc)
    const lookup = vi.fn().mockResolvedValueOnce([null, PREVIEW_SOURCE_UNAVAILABLE]).mockResolvedValue([null])
    expect(await unavailableCandidate(doc, 'p', choices, { lookup })).toBe(second)
    expect(lookup).toHaveBeenCalledExactlyOnceWith([a, b].map(({ url }) => ({ url, projectId: 'p', kind: 'image', profile: 'thumbnail' })))
    expect(await unavailableCandidate(doc, 'p', { [first]: choices[first] }, { lookup })).toBeUndefined()
    expect(doc).toEqual(before)
    b.url = b.url.replace('asset/p/', 'asset/other/')
    expect(await unavailableCandidate(doc, 'p', choices, { lookup })).toBe(second)
    expect(lookup).toHaveBeenCalledTimes(2)
  })
  it('removes a candidate and its own draft and version data from just the chosen asset', () => {
    const a = image('a'), b = image('b')
    const doc = fixture(), writing = { prompt: '底片', profile: { mode: 'builtin' as const, source: '', fingerprint: '' } }
    doc.generation[first] = { ...doc.generation[first], selected: b, provisional: a, status: 'ready',
      editedPrompts: { a: { prompt: '草稿' }, b: { prompt: '留下' } }, writingByImage: { a: writing, b: writing },
      sourcesByImage: { a: [], b: [{ sourceId: null, sourceName: '参考', mediaKey: 'a', pinned: true }] },
      externalReferences: { 测试: a } }
    doc.candidateReviewChoices = { [first]: { key: 'a', previous: 'b' }, [second]: { key: 'a' } }
    const saved = removeDramaCandidate(doc, 'p', first, a)
    expect(saved.generation[first].history).toEqual([b])
    expect(saved.generation[first].provisional).toBeUndefined()
    expect(effectiveDramaImage(saved.generation[first])).toEqual(b)
    expect(saved.generation[first]).toMatchObject({ status: 'ready', selected: b, externalReferences: { 测试: a },
      editedPrompts: { b: { prompt: '留下' } }, sourcesByImage: { b: doc.generation[first].sourcesByImage!.b } })
    for (const field of ['editedPrompts', 'writingByImage', 'sourcesByImage'] as const) {
      expect(Object.keys(saved.generation[first][field]!)).toEqual(['b'])
    }
    expect(saved.candidateReviewChoices).toEqual({ [second]: { key: 'a' } })
    expect(saved.generation[second]).toBe(doc.generation[second])
    expect(doc.generation[first].history).toEqual([a, b])
  })
  it('leaves remaining candidates unapproved and resets an empty asset to idle', () => {
    const doc = fixture(), [a, b] = doc.generation[first].history
    doc.generation[first].provisional = a
    doc.candidateReviewChoices = { [first]: { key: b.mediaKey } }
    const after = removeDramaCandidate(doc, 'p', first, a)
    expect(after.generation[first]).toMatchObject({ status: 'review', history: [b] })
    expect(after.generation[first].selected).toBeUndefined()
    expect(after.candidateReviewChoices).toBe(doc.candidateReviewChoices)
    expect(removeDramaCandidate(after, 'p', first, b).generation[first]).toMatchObject({ status: 'idle', history: [] })
  })
  it('requires a different final image and retains a turnaround source until its sheets are removed', () => {
    const doc = fixture(), record = doc.generation[first], [a, b] = record.history
    record.selected = b; record.status = 'ready'; record.turnaroundSources = { b: 'a' }
    expect(dramaCandidateRemovalIssue(record, b)).toContain('另一张定稿')
    expect(() => removeDramaCandidate(doc, 'p', first, b)).toThrow('定稿')
    expect(() => removeDramaCandidate(doc, 'p', first, a)).toThrow('底图')
    record.selected = image('other')
    const after = removeDramaCandidate(doc, 'p', first, b)
    expect(after.generation[first].turnaroundSources).toEqual({})
    expect(removeDramaCandidate(after, 'p', first, a).generation[first].selected).toEqual(record.selected)
  })
  it('ignores an archived sheet missing from every selection and removes only its dangling source relationship', () => {
    const doc = fixture(), record = doc.generation[first], [a] = record.history
    record.turnaroundSources = { removedSheet: 'a', otherRemovedSheet: 'otherBase' }
    const saved = removeDramaCandidate(doc, 'p', first, a)
    expect(saved.generation[first].turnaroundSources).toEqual({ otherRemovedSheet: 'otherBase' })
  })
  it('checks the current job, asset and project before changing a saved record', () => {
    const doc = fixture(), a = image('a')
    expect(() => removeDramaCandidate(doc, 'other', first, a)).toThrow('当前项目')
    expect(() => removeDramaCandidate(doc, 'p', first, image('missing'))).toThrow('已移除')
    for (const status of ['running', 'recoverable'] as const) {
      doc.generation[first].status = status
      expect(() => removeDramaCandidate(doc, 'p', first, a)).toThrow('生成任务')
    }
    doc.library = { ...doc.library, assets: doc.library.assets.map(asset => asset.id === first ? { ...asset, archived: true } : asset) }
    expect(() => removeDramaCandidate(doc, 'p', first, a)).toThrow('归档')
  })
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
  it('lets a user clear the draft when a prop is no longer produced independently', () => {
    const doc = fixture()
    const prop = doc.library.assets.find(asset => asset.category === 'prop')!
    const choice = { key: 'a' }
    const draft = setCandidateChoice(doc, 'p', prop.id, undefined, choice)
    draft.library = { ...doc.library, assets: doc.library.assets.map(asset => asset.id === prop.id
      ? { ...asset, propProduction: { status: 'review', decision: 'integrated', reason: '随景制作' } } : asset) }
    expect(() => commitCandidateChoices(draft, 'p', { [prop.id]: choice })).toThrow('定稿已变化')
    expect(setCandidateChoice(draft, 'p', prop.id, choice).candidateReviewChoices).toEqual({})
  })
})
