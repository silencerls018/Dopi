import { expect, it } from 'vitest'
import { addManualAsset, addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import { importDramaMasterTable, type DramaLibrary } from './model'
import { buildCharacterGroups } from './characterLooks'
import { buildSceneVariantGroups } from './sceneVariants'
import { breakdownWritingInventory } from './breakdownAssetInventory'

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
