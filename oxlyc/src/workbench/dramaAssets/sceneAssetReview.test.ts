import { expect, it } from 'vitest'
import { importDramaMasterTable } from './model'
import { addSceneSupplements } from '../../../electron/shared/drama/sceneSupplements'
import { addIdentityRule, identityUsageKey } from '../../../electron/shared/drama/identity'
import { readReviewCandidates, sourceForScene } from './sceneAssetReview'

const raw = { meta: {}, assets: { 人物资产: [], 道具资产: [['铜钥匙', '01', '原始提示词']], 场景资产: [] },
  roles: [{ key: 'lin', name: '林岚', type: '主角' }], rows: [], scene_index: [{ sc: '01', scname: '车站', props: ['铜钥匙'] }, { sc: '02', scname: '车内' }] }
const script = 'SC01 车站\n他拿起铜钥匙。\nSC02 车内\n她收起铜钥匙，看了一眼地图。'

it('links an existing asset without replacing edits and keeps confirmed additions across imports', () => {
  const library = importDramaMasterTable(raw)
  const key = library.assets[0]
  key.prompt = '手工定稿词'
  key.name = '开门用的钥匙'
  const linked = addSceneSupplements(library, '02', [{ category: 'prop', name: key.name, quote: '她收起铜钥匙' }])
  expect(linked.assets).toHaveLength(1)
  expect(linked.assets[0]).toMatchObject({ id: key.id, prompt: '手工定稿词', name: key.name })
  expect(key.usages.map(u => u.sceneId)).toEqual(['01'])
  const extra = addSceneSupplements(linked, '02', [
    { category: 'character', name: '林岚（出行装）' }, { category: 'scene', name: '后车厢' }, { category: 'prop', name: '地图' },
  ])
  expect(extra.assets.find(a => a.category === 'character')).toMatchObject({ subjectId: 'role:lin', isLead: true })
  expect(addSceneSupplements(extra, '02', [{ category: 'prop', name: '地图' }])).toBe(extra)
  const restored = importDramaMasterTable({ ...raw, dopi_asset_supplements: extra.supplements }, extra)
  expect(restored.assets.map(a => [a.id, a.prompt, a.archived, a.usages])).toEqual(extra.assets.map(a => [a.id, a.prompt, a.archived, a.usages]))
  expect(importDramaMasterTable(raw, restored).supplements).toEqual(extra.supplements)
  expect(importDramaMasterTable({ ...raw, dopi_asset_supplements: extra.supplements }).assets.filter(a => !a.archived)).toHaveLength(4)
})

it('retains a confirmed scene on a previously split variant when importing again', () => {
  const library = importDramaMasterTable(raw)
  const origin = library.assets[0]
  const split = addIdentityRule(library, { kind: 'split', sourceId: origin.id, targetId: 'split-key',
    name: '磨损的钥匙', editPrompt: '保留齿形，增加划痕', uses: [identityUsageKey(origin.usages[0])] })
  const added = addSceneSupplements(split, '02', [{ category: 'prop', name: '磨损的钥匙' }])
  const restored = importDramaMasterTable(raw, added)
  expect(restored.assets.find(a => a.id === 'split-key')?.usages.map(u => u.sceneId)).toEqual(['01', '02'])
})

it('checks evidence against one scene and filters registered assets, aliases and repeated suggestions', () => {
  const library = importDramaMasterTable(raw)
  const text = sourceForScene(library, '02', script, raw)
  expect(text).toBe('SC02 车内\n她收起铜钥匙，看了一眼地图。')
  const candidate = { category: 'prop', name: '地图', quote: '看了一眼地图。', reason: '需要在地图上叠加可读的行车路线' }
  const review = readReviewCandidates(JSON.stringify({ candidates: [candidate, candidate, { ...candidate, quote: '他拿起铜钥匙。' },
    { ...candidate, category: 'video' }] }), text, library, '02')
  expect(review).toEqual({ items: [candidate], unverified: 2 })
  expect(readReviewCandidates(JSON.stringify({ candidates: [{ category: 'prop', name: '铜钥匙', quote: '拿起铜钥匙' }] }),
    sourceForScene(library, '01', script), library, '01').items).toEqual([])
  expect(() => readReviewCandidates('bad response', text, library, '02')).toThrow()
})

it('requires user-supplied scene text when repeated scene headings cannot be disambiguated', () => {
  const library = importDramaMasterTable(raw)
  expect(sourceForScene(library, '01', script, raw, true)).toBe('')
  const unbounded = '他拿起铜钥匙。\n她收起铜钥匙，看了一眼地图。'
  expect(sourceForScene(library, '01', unbounded, { source_check: { '01': [{ quote: '他拿起铜钥匙。' }] } })).toBe('')
  const repeated = 'EP 1\nSC01 车站\n他到了。\nEP 2\nSC01 车站\n她走了。'
  expect(sourceForScene(library, '01', repeated, raw)).toBe('')
  expect(sourceForScene(library, '01', repeated, { ...raw, source_check: { '01': [{ quote: '她走了。' }] } })).toContain('她走了。')
  expect(() => addSceneSupplements(library, '03', [{ name: '地图', category: 'prop' }])).toThrow('场次')
})
