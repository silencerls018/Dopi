import { describe, expect, it } from 'vitest'
import { addManualAsset } from '../../../electron/shared/drama/sceneSupplements'
import { dramaVideoAssetDirectory } from '../../../electron/shared/drama/videoAssetDirectory'
import { identityUsageKey } from './identity'
import { changeLibraryIdentity } from './identityDocument'
import type { LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'
import { removeLibraryAssets } from './removeLibraryAssets'

const raw = {
  assets: { 人物资产: [], 场景资产: [], 道具资产: [] }, rows: [],
  roles: [{ key: 'lin', name: '林岚', type: '主角' }],
  scene_index: [{ sc: '1-1', scname: '车站' }, { sc: '1-2', scname: '列车' }],
}
const source = { ...raw,
  assets: { ...raw.assets, 道具资产: [['红票', '', '红色车票'], ['纸票', '', '纸质票根']] },
  scene_index: [
    { sc: '1-1', scname: '入站', props: ['红票'] },
    { sc: '1-2', scname: '验票', props: ['纸票'] },
    { sc: '1-5', scname: '雨后', props: ['红票'] },
  ],
}
const image = { projectId: 'p', url: 'oxlyc-local://asset/p/img.png', mediaKey: 'img.png', name: '定稿' }
function setup(library = importDramaMasterTable(source)): LibraryDocument {
  return { version: 1, library, layout: {}, generation: {} }
}

describe('删除全剧资产', () => {
  it.each(['character', 'scene', 'prop'] as const)('can delete the only %s, replay old drafts and create a fresh namesake', category => {
    const item = { category, name: '无名' }
    const { library, assetId } = addManualAsset(importDramaMasterTable(raw), item, ['1-1'], '原提示词')
    const doc = setup(library)
    const draft = { ...raw, dopi_asset_supplements: library.supplements }
    doc.skillSource = { skillId: '', version: '', sha256: '', promptSource: '', script: '', sourceChecked: true, html: '', raw: draft }
    doc.generation[assetId] = { status: 'ready', selected: image, history: [image] }
    const original = structuredClone(doc)
    const erased = removeLibraryAssets(doc, [assetId])
    expect(doc).toEqual(original)
    expect(erased.library.assets).toMatchObject([{ id: assetId, userDeleted: true, archived: true }])
    expect(erased.library.supplements).toEqual([])
    expect(erased.skillSource?.raw.dopi_asset_supplements).toEqual([])
    expect(erased.generation[assetId]).toEqual(doc.generation[assetId])
    expect(dramaVideoAssetDirectory(erased, 'p')).toEqual([])
    const replay = importDramaMasterTable(draft, erased.library)
    expect(replay.assets.filter(a => !a.archived)).toEqual([])
    const next = addManualAsset(replay, item, ['1-2'], '新提示词')
    expect(next.assetId).not.toBe(assetId)
    const restored = importDramaMasterTable(draft, next.library)
    expect(restored.assets.filter(a => !a.archived)).toMatchObject([{ id: next.assetId, prompt: '新提示词', usages: [{ sceneId: '1-2' }] }])
    expect(erased.generation[next.assetId]).toBeUndefined()
  })

  it('keeps script imports from overriding a removal or replacing a manually recreated namesake', () => {
    const doc = setup()
    const [removed, kept] = doc.library.assets
    const erased = removeLibraryAssets(doc, [removed.id])
    const replay = importDramaMasterTable(source, erased.library)
    expect(replay.assets.filter(a => !a.archived).map(a => a.id)).toEqual([kept.id])
    const next = addManualAsset(replay, { category: 'prop', name: removed.canonicalName }, [], '用户补录')
    const restored = importDramaMasterTable(source, importDramaMasterTable(source, next.library))
    expect(restored.assets.find(a => a.id === removed.id)).toMatchObject({ userDeleted: true, archived: true })
    expect(restored.assets.find(a => a.id === next.assetId)).toMatchObject({ archived: false, prompt: '用户补录', usages: [] })
  })

  it.each(['character', 'scene', 'prop'] as const)('keeps sibling versions when a %s source is removed', category => {
    const name = category === 'character' ? '林岚' : category === 'scene' ? '车站' : '车票'
    const original = addManualAsset(importDramaMasterTable(raw), { category, name }, ['1-1'], '')
    const addVersion = (library: typeof original.library, variant: string) => addManualAsset(library,
      { category, name: name + '（' + variant + '）', lookOfId: original.assetId, lookKind: 'state', variant }, ['1-2'], variant)
    const one = addVersion(original.library, '雨中')
    const two = addVersion(one.library, '雨后')
    const doc = setup(two.library)
    const withoutSecond = removeLibraryAssets(doc, [two.assetId])
    expect(withoutSecond.library.assets.filter(a => !a.archived).map(a => a.id)).toEqual([original.assetId, one.assetId])
    const erased = removeLibraryAssets(doc, [original.assetId])
    for (const library of [erased.library, importDramaMasterTable(raw, erased.library)]) {
      const active = library.assets.filter(a => !a.archived)
      expect(active.map(a => a.id)).toEqual([one.assetId, two.assetId])
      expect(active.map(a => a.prompt)).toEqual(['雨中', '雨后'])
      expect(active.flatMap(a => a.dependencies.map(dep => dep.sourceId))).not.toContain(original.assetId)
      if (category === 'character') expect(active[1].dependencies[0]).toMatchObject({ sourceId: one.assetId, editPrompt: '雨后' })
    }
  })

  it('clears only drafts belonging to the deleted portrait and its re-linked looks', () => {
    const base = addManualAsset(importDramaMasterTable(raw), { category: 'character', name: '林岚' }, [], '')
    const look = addManualAsset(base.library, { category: 'character', name: '林岚（雨中）',
      variant: '雨中', lookOfId: base.assetId, lookKind: 'outfit' }, [], '灰色风衣')
    const other = addManualAsset(look.library, { category: 'character', name: '周宁' }, [], '')
    const doc = setup(other.library)
    doc.generationTextDrafts = Object.fromEntries(doc.library.assets.map(asset => [asset.id, {
      subjectId: asset.subjectId, direction: asset.id === other.assetId ? '' : '穿高跟鞋',
    }]))
    const erased = removeLibraryAssets(doc, [base.assetId])
    expect(erased.generationTextDrafts).toEqual({ [other.assetId]: doc.generationTextDrafts[other.assetId] })
    expect(doc.generationTextDrafts[look.assetId].direction).toBe('穿高跟鞋')
    expect(erased.library.assets.find(a => a.id === look.assetId)?.prompt).toBe('灰色风衣')
  })

  it('drops a generated edit instruction that now has no image but preserves hand-entered text', () => {
    const original = addManualAsset(importDramaMasterTable(raw), { category: 'scene', name: '车站' }, [], '')
    const item = { category: 'scene', name: '车站（夜）', lookOfId: original.assetId, variant: '夜', lookKind: 'state' } as const
    const auto = addManualAsset(original.library, item, [], '')
    const prompt = auto.library.assets[1].prompt
    expect(prompt).toContain('图1')
    const manual = addManualAsset(original.library, item, [], prompt)
    const clear = removeLibraryAssets(setup(auto.library), [original.assetId])
    const keep = removeLibraryAssets(setup(manual.library), [original.assetId])
    expect(clear.library.assets[1].prompt).toBe('')
    expect(keep.library.assets[1].prompt).toBe(prompt)
  })

  it('leaves a detached split visible, without bringing merged sources back on import', () => {
    const doc = setup()
    const [target, other] = doc.library.assets
    const merged = changeLibraryIdentity(doc, { kind: 'merge', sourceId: other.id, targetId: target.id })
    const split = changeLibraryIdentity(merged, { kind: 'split', sourceId: target.id, targetId: 'wet', name: '湿票',
      editPrompt: '打湿票面', uses: [identityUsageKey(target.usages[1])] })
    const erased = removeLibraryAssets(split, [target.id])
    expect(erased.library.identityRules).toEqual([])
    const replay = importDramaMasterTable(source, erased.library)
    expect(replay.assets.filter(a => !a.archived)).toMatchObject([{ id: 'wet', usages: [{ sceneId: '1-5' }], dependencies: [] }])
  })

  it('detaches integrated props and discards only affected queue items and stale writing', () => {
    const doc = setup()
    const [target, other] = doc.library.assets
    const id = target.id, keep = other.id
    const prop = { ...other, id: 'attached', propProduction: { status: 'review', decision: 'integrated', hostId: id, reason: '随景' } } as const
    doc.library.assets.push(prop)
    const writing = { prompt: '文案', profile: { mode: 'asset', source: '资产提示词', fingerprint: '' } } as const
    doc.preparedImageWriting = { [id]: writing, [keep]: writing }
    doc.preparedImageWritingBySkill = { [id]: { '': writing }, [keep]: { '': writing } }
    doc.candidateReviewChoices = { [id]: { key: 'photo' } }
    doc.layout = { [id]: { x: 1, y: 0 }, [keep]: { x: 5, y: 5 } }
    doc.generationBatches = { b: { id: 'b', total: 3, remaining: [id, 'pinned', keep], reviewReferences: [id, keep],
      writing: { [id]: writing, pinned: writing, [keep]: writing },
      settings: { referenceOverrides: { pinned: { image, sourceId: id, sourceName: target.name } },
        leadId: id, pauseForLead: true, regenerateIds: [id, keep] } } }
    doc.pendingImageWriting = { id: 'draft', context: { initialIds: [id], ids: [id], force: false, pause: false,
      writesPrompts: true, selection: '', target: { modelKey: 'm', label: 'm', parameters: {} } } }
    expect(() => removeLibraryAssets(doc, [id], new Set(['pinned']))).toThrow('找回')
    expect(() => removeLibraryAssets(doc, ['attached'], new Set([id]))).toThrow('找回')
    expect(removeLibraryAssets(doc, ['attached']).preparedImageWriting).toEqual({ [keep]: writing })
    const erased = removeLibraryAssets(doc, [id])
    expect(erased.library.assets[2].propProduction).toEqual({ status: 'review', reason: '随景' })
    expect(erased.layout).toEqual({ [keep]: doc.layout[keep] })
    expect(erased.candidateReviewChoices).toEqual({})
    expect(erased.preparedImageWriting).toEqual({ [keep]: writing })
    expect(erased.preparedImageWritingBySkill).toEqual({ [keep]: { '': writing } })
    expect(erased.pendingImageWriting).toBeUndefined()
    const otherPreview = { id: 'other', context: { ...doc.pendingImageWriting.context, ids: [keep], initialIds: [keep] } }
    const pinned = { id: 'pinned', context: { ...otherPreview.context,
      referenceOverrides: { [keep]: { image, sourceId: id, sourceName: target.name } } } }
    const multi = removeLibraryAssets({ ...doc, additionalImageWritings: [pinned, otherPreview] }, [id])
    expect(multi.pendingImageWriting).toEqual(otherPreview)
    expect(multi.additionalImageWritings).toBeUndefined()
    expect(erased.generationBatches?.b).toMatchObject({ total: 1, remaining: [keep], reviewReferences: [keep],
      writing: { [keep]: writing }, settings: { referenceOverrides: {}, pauseForLead: false, regenerateIds: [keep] } })
    expect(erased.generationBatches?.b.settings.leadId).toBeUndefined()
    expect(removeLibraryAssets(erased, [keep]).generationBatches).toEqual({})
  })

  it('rejects stale selections or uncollected results before making any changes', () => {
    const doc = setup()
    const ids = doc.library.assets.map(a => a.id)
    expect(() => removeLibraryAssets(doc, [])).toThrow('重新选择')
    expect(() => removeLibraryAssets(doc, [...ids, 'missing'])).toThrow('重新选择')
    for (const status of ['running', 'recoverable'] as const) {
      doc.generation[ids[1]] = { status, history: [] }
      expect(() => removeLibraryAssets(doc, ids)).toThrow('找回')
    }
    doc.generation[ids[1]] = { status: 'review', history: [], variantRuns: [{ runId: 'v1', status: 'recoverable' }] }
    expect(() => removeLibraryAssets(doc, ids)).toThrow('找回')
    expect(doc.library.assets.every(asset => !asset.archived)).toBe(true)
  })

  it('does not resume a later queued edit against a superseded source', () => {
    const base = addManualAsset(importDramaMasterTable(raw), { category: 'character', name: '林岚' }, [], '')
    const second = addManualAsset(base.library, { category: 'character', name: '林岚（雨衣）', variant: '雨衣',
      lookOfId: base.assetId, lookKind: 'outfit' }, [], '')
    const third = addManualAsset(second.library, { category: 'character', name: '林岚（湿透）', variant: '湿透',
      lookOfId: second.assetId, lookKind: 'state' }, [], '')
    const doc = setup(third.library)
    doc.generation[second.assetId] = { status: 'ready', selected: image, history: [image] }
    doc.generationBatches = { b: { id: 'b', total: 2, remaining: [second.assetId, third.assetId],
      writing: {}, settings: { regenerateIds: [second.assetId] } } }
    const result = removeLibraryAssets(doc, [base.assetId])
    expect(result.generationBatches).toEqual({})
    expect(result.generation[second.assetId].selected).toBe(image)
    expect(result.library.assets[2].dependencies[0].sourceId).toBe(second.assetId)
  })

  it('never cascades from an invalid saved merge to an unrelated active card', () => {
    const doc = setup()
    const [target, source] = doc.library.assets
    doc.library.identityRules = [{ kind: 'merge', sourceId: source.id, targetId: target.id }]
    const erased = removeLibraryAssets(doc, [target.id])
    expect(erased.library.assets.filter(asset => !asset.archived)).toEqual([source])
  })
})
