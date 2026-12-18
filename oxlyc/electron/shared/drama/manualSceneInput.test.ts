import { describe, expect, it } from 'vitest'
import { resolveManualScene } from './manualSceneInput'
import { importDramaMasterTable, type DramaLibrary } from './model'
import { addManualAsset, addSceneSupplements } from './sceneSupplements'

const empty: DramaLibrary = { version: 1, title: '手填场次', scenes: [], assets: [] }
const script = { roles: [], rows: [], assets: { 人物资产: [], 场景资产: [], 道具资产: [] } }
const prop = { name: '佩剑', category: 'prop' as const }
const entry = { id: '2-3', name: '雨夜' }

describe('manual scene entry', () => {
  it.each(['2-3 雨夜', '  2-3 · 雨夜  ', '第2集第3场 雨夜', '第二集第三场 雨夜', '第 2 集 · 第 3 场：雨夜', '第2集，第3场，雨夜', '０２－０３ 雨夜'])(
    'reads the supplied slate and title from %s', input => {
      expect(resolveManualScene(input, [])).toEqual({ existing: false, scene: entry })
      const legacy = { ...entry, id: '02-03' }
      expect(resolveManualScene(input, [legacy])).toEqual({ existing: true, scene: legacy })
    })
  it.each(['1', '2-3', '地铁站外', '24小时便利店'])('accepts the bare name or number %s', text => {
    expect(resolveManualScene(text, [])).toEqual({ existing: false, scene: { id: text, name: text } })
  })
  it('keeps the ID of a matching script scene and never guesses the episode from a bare ordinal', () => {
    const scene = { id: 'SC03', name: '学校' }
    expect(resolveManualScene('3', [scene, entry])).toEqual({ existing: true, scene })
    expect(resolveManualScene('雨夜', [entry])).toEqual({ existing: true, scene: entry })
    expect(() => resolveManualScene('3', [entry])).toThrow('完整编号')
    expect(() => resolveManualScene('2-3 学校', [entry])).toThrow('雨夜')
    expect(() => resolveManualScene('雨夜', [entry, { ...entry, id: '3-5' }])).toThrow('同名')
    expect(() => resolveManualScene('雨夜', [entry, { ...entry, id: '雨夜' }])).toThrow('同名')
    expect(() => resolveManualScene('2-3', [entry, { ...entry, id: '02-03' }])).toThrow('编号')
  })
  it.each(['', '   ', '·', 'constructor', ' __proto__ ', 'ｐｒｏｔｏｔｙｐｅ', 'toString', '一\n二', '1-1、1-2', '1-1,1-2',
    '1\u0000', '2-3 \u200B', '第2集', '２－', '１－１，１－２'])(
    'does not turn unsafe, empty or ambiguous input into a scene (%s)', input => {
      expect(() => resolveManualScene(input, [])).toThrow()
    })
})

describe('new scenes and their script-independent assignments', () => {
  it('requires scenes only for new submissions and rejects stale, contradictory or unselected entries atomically', () => {
    expect(addManualAsset(empty, prop, [], '').library.assets).toHaveLength(1)
    expect(() => addManualAsset(empty, prop, [], '', [])).toThrow('场次')
    expect(() => addManualAsset(empty, prop, ['1-1'], '', [])).toThrow('场次')
    expect(() => addManualAsset(empty, prop, ['1-1'], '', [entry])).toThrow('场次')
    expect(() => addManualAsset(empty, prop, ['2-3'], '', [entry, { ...entry, name: '冲突' }])).toThrow('场次')
    expect(empty.scenes).toEqual([])
    expect(empty.assets).toEqual([])
  })
  it('combines existing and typed scenes, deduplicates them and retains manual membership across script changes', () => {
    const base = addManualAsset(importDramaMasterTable({ ...script, scene_index: [{ sc: '1-1', scname: '月台' }] }), prop, ['1-1'], '', [])
    const added = addManualAsset(base.library, { ...prop, name: '佩剑（破损）', lookKind: 'state', lookOfId: base.assetId, variant: '破损' },
      ['2-3', '1-1', '2-3'], '', [entry, entry])
    expect(base.library.scenes.map(s => s.id)).toEqual(['1-1'])
    expect(added.library.scenes.map(s => s.id)).toEqual(['1-1', '2-3'])
    expect(added.library.assets[1].states).toEqual([{ label: '破损', scenes: ['1-1', '2-3'] }])
    const replayed = importDramaMasterTable(script, added.library)
    expect(replayed.scenes).toEqual([{ ...entry, fragments: [], manual: true }])
    expect(replayed.assets[1].usages.map(u => u.sceneId)).toEqual(['2-3'])
    expect(replayed.assets[1].states).toEqual([{ label: '破损', scenes: ['2-3'] }])
    const imported = importDramaMasterTable({ ...script, scene_index: [{ sc: '02-03', scname: '剧本正式标题' }],
      dopi_asset_supplements: added.library.supplements }, replayed)
    expect(imported.scenes).toEqual([{ id: '02-03', name: '剧本正式标题', fragments: [] }])
    expect(imported.assets[1].usages).toMatchObject([{ sceneId: '02-03', sceneName: '剧本正式标题' }])
    expect(imported.assets[1].states).toEqual([{ label: '破损', scenes: ['02-03'] }])
  })
  it('reuses a typed scene for subsequent cards and recovers it in another project from a saved draft alone', () => {
    const base = addManualAsset(empty, prop, [entry.id], '', [entry])
    const second = addManualAsset(base.library, { category: 'character', name: '林岚' }, [entry.id], '', [])
    const complete = addSceneSupplements(second.library, entry.id, [{ category: 'scene', name: '车站' }])
    const restored = importDramaMasterTable({ ...script, dopi_asset_supplements: complete.supplements })
    expect(restored.scenes).toEqual([{ ...entry, fragments: [], manual: true }])
    expect(restored.assets.map(a => a.usages.map(u => u.sceneId))).toEqual([['2-3'], ['2-3'], ['2-3']])
  })
  it('adopts an unambiguous title from the script but never assigns a repeated location to an arbitrary episode', () => {
    const text = { id: '雨夜', name: '雨夜' }
    const base = addManualAsset(empty, prop, [text.id], '', [text])
    const scene = { sc: '1-1', scname: text.name }
    const only = importDramaMasterTable({ ...script, scene_index: [scene] }, base.library)
    expect(only.scenes).toEqual([{ id: '1-1', name: text.name, fragments: [] }])
    expect(only.assets[0].usages).toMatchObject([{ sceneId: '1-1', sceneName: '雨夜' }])
    const another = importDramaMasterTable({ ...script, scene_index: [{ ...scene, sc: '2-3' }, { sc: '1-1', scname: '晴天' }],
      dopi_asset_supplements: base.library.supplements }, only)
    expect(another.scenes).toHaveLength(2)
    expect(another.assets[0].usages).toMatchObject([{ sceneId: '2-3', sceneName: '雨夜' }])
    expect(importDramaMasterTable(script, another).scenes).toEqual([{ ...text, fragments: [], manual: true }])
    const repeated = importDramaMasterTable({ ...script, scene_index: [scene, { ...scene, sc: '2-1' }] }, base.library)
    expect(repeated.assets[0].usages).toMatchObject([{ sceneId: '雨夜' }])
  })
  it('does not resurrect deleted cards or orphan their typed scenes when reopening an older draft', () => {
    const base = addManualAsset(empty, prop, [entry.id], '', [entry])
    const deleted: DramaLibrary = { ...base.library, assets: base.library.assets.map(a => ({ ...a, archived: true, userDeleted: true })) }
    const replayed = importDramaMasterTable({ ...script, dopi_asset_supplements: base.library.supplements }, deleted)
    expect(replayed.scenes).toEqual([])
    expect(replayed.assets.every(a => a.archived)).toBe(true)
    expect(() => importDramaMasterTable({ ...script, dopi_asset_supplements: [
      { ...base.library.supplements![1], sceneId: '__proto__' },
    ] })).toThrow()
  })
})
