import { expect, it } from 'vitest'
import { addManualAsset, addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import { importDramaMasterTable, type DramaLibrary } from './model'
import { buildCharacterGroups, manualEpisodeGroups } from './characterLooks'
import { buildSceneVariantGroups } from './sceneVariants'
import { breakdownWritingInventory } from './breakdownAssetInventory'
import { removeLibraryAssets } from './removeLibraryAssets'

const empty: DramaLibrary = { version: 1, title: '我的项目', scenes: [], assets: [] }
const raw = {
  assets: { 人物资产: [], 场景资产: [], 道具资产: [] }, rows: [],
  roles: [{ key: 'lin', name: '林岚', type: '主角' }],
  scene_index: [{ sc: '1-1', scname: '车站' }, { sc: '1-2', scname: '列车' }],
}
const prop = { category: 'prop', name: '铜钥匙' } as const

it('keeps library additions out of paid per-script writing while still processing real script rows', () => {
  const extra = addManualAsset(importDramaMasterTable(raw), prop, ['1-1'], '')
  const { library, pending } = breakdownWritingInventory({ ...raw,
    assets: { ...raw.assets, 场景资产: [['月台', '1-1', '']] }, dopi_asset_supplements: extra.library.supplements })
  expect(library.assets).toHaveLength(2)
  expect(pending.map(a => a.name)).toEqual(['月台'])
})

it('keeps a manually created card without a scene and replays only current scene memberships in script order', () => {
  const library = importDramaMasterTable(raw)
  const { library: next, assetId } = addManualAsset(library, prop, ['1-2', '1-1', '1-2'], '  手工提示词  ')
  expect(library.assets).toEqual([])
  expect(next.assets[0].usages.map(u => u.sceneId)).toEqual(['1-1', '1-2'])
  expect(addSceneSupplements(next, '1-2', [prop])).toBe(next)
  const refreshed = importDramaMasterTable({ ...raw, scene_index: [] }, next)
  expect(refreshed.assets).toMatchObject([{ id: assetId, prompt: '手工提示词', usages: [], scope: '', archived: false }])
  const same = { ...raw, assets: { ...raw.assets, 道具资产: [['铜钥匙', '1-1', '剧本提示词']] } }
  const again = importDramaMasterTable(same, refreshed)
  expect(again.assets).toMatchObject([{ id: assetId, prompt: '手工提示词', archived: false }])
  expect(importDramaMasterTable(raw, again).assets).toMatchObject([{ id: assetId, prompt: '手工提示词', archived: false }])
})

it('uses the existing cast, creates a single base, and preserves a second look’s authored change after reload', () => {
  const library = importDramaMasterTable(raw)
  const base = addManualAsset(library, { category: 'character', name: '林岚（常服）' }, ['1-1'], '站在月台上')
  const next = addManualAsset(base.library, { category: 'character', name: '林岚（雨衣）' }, ['1-2'], '穿蓝色雨衣，头发淋湿')
  const restored = importDramaMasterTable(raw, next.library)
  expect(restored.assets[1]).toMatchObject({ subjectId: 'role:lin', isLead: true, variant: '雨衣', prompt: '穿蓝色雨衣，头发淋湿',
    dependencies: [{ sourceId: base.assetId, editPrompt: '穿蓝色雨衣，头发淋湿' }] })
  expect(buildCharacterGroups({ library: restored }, [])).toHaveLength(1)
})

it('groups scene versions, keeps a same-name prop distinct, and rejects invalid or repeated entries without writing', () => {
  const first = addManualAsset(empty, { category: 'scene', name: 'Studio（夜）' }, [], '')
  const second = addManualAsset(first.library, { category: 'scene', name: 'Studio（日）' }, [], '')
  expect(buildSceneVariantGroups(second.library.assets)[0].versions.map(row => row.label)).toEqual(['夜', '日'])
  expect(() => addManualAsset(second.library, { category: 'scene', name: '  STUDIO(夜) ' }, [], '')).toThrow('同名')
  expect(() => addManualAsset(second.library, { category: 'scene', name: 'Studio (夜)' }, [], '')).toThrow('场景版本')
  expect(() => addManualAsset(second.library, { category: 'prop', name: '  ' }, [], '')).toThrow('名称')
  expect(() => addManualAsset(second.library, prop, ['1-3'], '')).toThrow('场次')
  const third = addManualAsset(second.library, { category: 'prop', name: 'Studio（夜）' }, [], '')
  expect(new Set(third.library.assets.map(a => a.id)).size).toBe(3)
  expect(empty.assets).toEqual([])
})

it('adds an outfit and a separate state to the selected identity even with a renamed card and another actor of the same name', () => {
  const script = { ...raw, roles: [...raw.roles, { key: 'guest', name: '林岚', type: '配角' }],
    assets: { ...raw.assets, 人物资产: [['旧服', '1-1', '黑色上衣'], ['同名演员', '1-2', '绿色上衣']] },
    asset_versions: { 人物资产: { 旧服: { role_key: 'lin' }, 同名演员: { role_key: 'guest' } } } }
  const library = importDramaMasterTable(script)
  const original = library.assets[0]
  original.name = '旧日照片'
  const coat = addManualAsset(library, { category: 'character', name: '林岚（雨衣）', lookKind: 'outfit', variant: '雨衣',
    lookOfId: original.id }, ['1-1'], '蓝色雨衣')
  const state = addManualAsset(coat.library, { category: 'character', name: '林岚（受伤（轻微））', lookKind: 'state',
    variant: '受伤（轻微）', lookOfId: coat.assetId }, ['1-2'], '')
  expect(state.library.assets[0]).toBe(original)
  for (const doc of [state.library, importDramaMasterTable(script, state.library)]) {
    expect(doc.assets.find(a => a.id === coat.assetId)).toMatchObject({ subjectId: 'role:lin', isLead: true, variant: '雨衣',
      prompt: '蓝色雨衣', usages: [{ sceneId: '1-1', roleKey: 'lin', fit: '雨衣', state: '' }],
      dependencies: [{ sourceId: original.id, editPrompt: '蓝色雨衣', editKind: 'wardrobe' }] })
    expect(doc.assets.find(a => a.id === state.assetId)).toMatchObject({ subjectId: 'role:lin', variant: '受伤（轻微）',
      states: [{ label: '受伤（轻微）', scenes: ['1-2'] }], usages: [{ sceneId: '1-2', state: '受伤（轻微）', fit: '' }],
      dependencies: [{ sourceId: coat.assetId }] })
    const groups = buildCharacterGroups({ library: doc }, [])
    expect(groups.map(g => [g.key, g.looks.length])).toEqual([['role:lin', 3], ['role:guest', 1]])
  }
})

it('links an unassigned look without a script or role metadata and respects explicit deletions on replay', () => {
  const base = addManualAsset(empty, { category: 'character', name: '守卫' }, [], '')
  base.library.assets[0].subjectId = ''
  const item = { category: 'character', name: '守卫（执勤）', variant: '执勤', lookKind: 'state', lookOfId: base.assetId } as const
  const added = addManualAsset(base.library, item, [], '')
  expect(added.library.assets[1]).toMatchObject({ usages: [], states: [{ label: '执勤', scenes: [] }] })
  expect(buildCharacterGroups({ library: added.library }, [])[0].looks).toHaveLength(2)
  expect(() => addManualAsset(added.library, item, [], '')).toThrow('同名')
  expect(() => addManualAsset(base.library, { ...item, variant: '' }, [], '')).toThrow('名称')
  expect(() => addManualAsset(base.library, { ...item, category: 'prop' }, [], '')).toThrow('原资产')
  const deleted = added.library.assets[1]
  deleted.archived = deleted.userDeleted = true
  const again = addManualAsset(added.library, item, [], '')
  expect(again.assetId).not.toBe(added.assetId)
  const replayed = importDramaMasterTable({ ...raw, dopi_asset_supplements: added.library.supplements }, again.library)
  expect(replayed.assets.filter(a => !a.archived).map(a => a.id)).toEqual([base.assetId, again.assetId])
  expect(replayed.supplements?.some(s => s.assetId === added.assetId)).toBe(false)
})

it.each([
  ['scene', '车站', '白天', '夜晚'],
  ['prop', '铜钥匙', '完整', '破损'],
] as const)('adds %s states with independent prompts and scene assignments, keeping the source as reference', (category, subject, before, after) => {
  const library = importDramaMasterTable(raw)
  const base = addManualAsset(library, { category, name: subject + '（' + before + '）', variant: before, lookKind: 'state' }, ['1-1'], '底图')
  const item = { category, name: subject + '（' + after + '）', lookOfId: base.assetId, variant: after, lookKind: 'state' as const }
  const added = addManualAsset(base.library, item, ['1-2'], '')
  for (const doc of [added.library, importDramaMasterTable(raw, added.library),
    importDramaMasterTable({ ...raw, dopi_asset_supplements: added.library.supplements })]) {
    const [first, second] = doc.assets
    expect(first).toMatchObject({ subject, variant: before, states: [{ label: before, scenes: ['1-1'] }], dependencies: [] })
    expect(second).toMatchObject({ subject, subjectId: first.subjectId, variant: after, usages: [{ sceneId: '1-2', state: after }],
      states: [{ label: after, scenes: ['1-2'] }], dependencies: [{ sourceId: first.id, editPrompt: expect.stringContaining(after) }] })
  }
})

it('groups only known episode assignments and leaves unnumbered scenes selectable separately', () => {
  const library = importDramaMasterTable({ ...raw, scene_index: [{ sc: '2-1', scname: '月台' }, ...raw.scene_index, { sc: '3', scname: '尾声' }] })
  expect(manualEpisodeGroups({ library })).toEqual([['1', ['1-1', '1-2']], ['2', ['2-1']]])
  expect(manualEpisodeGroups({ library, skillSource: { raw: { meta: { episode_label: '不分集' } } } })).toEqual([])
  expect(manualEpisodeGroups({ library: empty })).toEqual([])
})

it('does not reattach a namesake or infer missing scene assignments from a partial draft', () => {
  const script = { ...raw, roles: [...raw.roles, { key: 'guest', name: '林岚', type: '配角' }],
    dopi_asset_supplements: [{ category: 'character', name: '林岚（雨衣）', lookKind: 'outfit', variant: '雨衣',
      sceneId: null, assetId: 'new', lookOfId: 'omitted-parent' }] }
  const library = importDramaMasterTable(script)
  expect(library.assets[0]).toMatchObject({ dependencies: [], usages: [], variant: '雨衣' })
  const evidence = { ...script, rows: [{ asset: '林岚（雨衣）', sc: '1-1', role_key: 'guest' }] }
  const [group] = buildCharacterGroups({ library, skillSource: { raw: evidence } }, [])
  expect(group.key).toBe('asset:new')
  expect(group.looks[0].episodes).toEqual([])
})

it('keeps the explicit script dependency when the previous reference would create a cycle', () => {
  const base = addManualAsset(importDramaMasterTable(raw), prop, [], '')
  const child = addManualAsset(base.library, { category: 'prop', name: '铜钥匙（破损）', variant: '破损',
    lookOfId: base.assetId, lookKind: 'state' }, [], '')
  const replay = importDramaMasterTable({ ...raw,
    assets: { ...raw.assets, 道具资产: [['铜钥匙', '', '完整'], ['铜钥匙（破损）', '', '破损']] },
    asset_versions: { 道具资产: { 铜钥匙: { source_asset: '铜钥匙（破损）', edit_prompt: '修复缺口' } } } }, child.library)
  expect(replay.assets[0].dependencies).toMatchObject([{ sourceId: child.assetId }])
  expect(replay.assets[1].dependencies).toEqual([])
})

it('temporarily drops the reference in a partial reanalysis and restores it only if the original returns', () => {
  const script = { ...raw, assets: { ...raw.assets, 道具资产: [['铜钥匙', '', '原图']] } }
  const library = importDramaMasterTable(script)
  const lookOfId = library.assets[0].id
  const state = { category: 'prop', lookOfId, lookKind: 'state' } as const
  const first = addManualAsset(library, { ...state, name: '铜钥匙（破损）', variant: '破损' }, [], '')
  const second = addManualAsset(first.library, { ...state, name: '铜钥匙（生锈）', variant: '生锈' }, [], '手写的变化说明')
  const partial = importDramaMasterTable(raw, second.library)
  expect(partial.assets.filter(a => !a.archived)).toMatchObject([
    { dependencies: [], prompt: '' }, { dependencies: [], prompt: '手写的变化说明' }])
  const restored = importDramaMasterTable(script, partial)
  expect(restored.assets.filter(a => a.id !== lookOfId)).toMatchObject([
    { dependencies: [{ sourceId: lookOfId }], prompt: expect.stringContaining('破损') },
    { dependencies: [{ sourceId: lookOfId }], prompt: '手写的变化说明' }])
})

it.each(['prop', 'scene'] as const)('links only the selected legacy %s card when no subject id was stored', category => {
  const first = addManualAsset(empty, { category, name: '模型' }, [], '')
  const base = first.library.assets[0]
  base.subjectId = base.subject = ''
  first.library.assets.push({ ...base, id: 'other', canonicalName: '另一个模型' })
  const next = addManualAsset(first.library, { category, name: '模型（破损）', variant: '破损',
    lookOfId: first.assetId, lookKind: 'state' }, [], '')
  expect(base.subjectId).toBe('')
  const [group] = buildSceneVariantGroups(next.library.assets, [], category)
  expect(group.name).toBe('模型')
  expect(group.versions.map(version => version.asset.id)).toEqual([first.assetId, next.assetId])
  expect(next.library.assets[1].subjectId).toBe('')
})

it.each([
  ['character', '林岚', '常服', '礼服'],
  ['scene', '车站', '白天', '夜晚'],
  ['prop', '铜钥匙', '完整', '破损'],
] as const)('recreates a removed %s state from its surviving version without restoring old scene assignments', (category, subject, before, after) => {
  const name = subject + '（' + before + '）'
  const key = category === 'character' ? '人物资产' : category === 'scene' ? '场景资产' : '道具资产'
  const script = { ...raw, assets: { ...raw.assets, [key]: [[name, '1-1', '原始提示词']] },
    scene_index: [{ ...raw.scene_index[0], scenes: category === 'scene' ? [name] : [], props: category === 'prop' ? [name] : [] },
      raw.scene_index[1], { sc: '2-1', scname: '机场' }],
    rows: category === 'character' ? [{ ...raw.scene_index[0], role_key: 'lin', asset: name, fit: before, state: '无', props: [], scenes: [] }] : [] }
  const library = importDramaMasterTable(script)
  const original = library.assets[0]
  const item = { category, name: subject + '（' + after + '）', variant: after, lookOfId: original.id, lookKind: 'state' as const }
  const second = addManualAsset(library, item, ['1-2'], '第二版')
  const erased = removeLibraryAssets({ version: 1, layout: {}, generation: {}, library: second.library }, [original.id])
  const draft = { ...script, dopi_asset_supplements: second.library.supplements }
  const reloaded = importDramaMasterTable(draft, erased.library)
  const replacement = addManualAsset(reloaded, { ...item, lookOfId: second.assetId, name, variant: before }, ['2-1'], '新状态')
  expect(replacement.assetId).not.toBe(original.id)
  const replay = importDramaMasterTable(draft, replacement.library)
  for (const doc of [replacement.library, replay, importDramaMasterTable(script, replay)]) {
    const active = doc.assets.filter(a => !a.archived)
    expect(active).toHaveLength(2)
    expect(active.find(a => a.id === second.assetId)).toMatchObject({ dependencies: [], usages: [{ sceneId: '1-2' }] })
    expect(active.find(a => a.id === replacement.assetId)).toMatchObject({ variant: before, prompt: '新状态',
      dependencies: [{ sourceId: second.assetId }], usages: [{ sceneId: '2-1' }], states: [{ label: before, scenes: ['2-1'] }] })
  }
})
