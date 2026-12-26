import { expect, it } from 'vitest'
import { importDramaMasterTable, type DramaLibrary } from '../shared/drama/model'
import { addIdentityRule } from '../shared/drama/identity'
import { addManualAsset } from '../shared/drama/sceneSupplements'
import { appendAnalysisCards } from './analysisPublication'

type RoleLook = [string, string, string]

function breakdown(sc: string, cast: RoleLook[], props: string[] = []): DramaLibrary {
  return importDramaMasterTable({
    meta: {}, scene_index: [{ sc, scname: '车站' }],
    roles: [...new Map(cast.map(([key, name]) => [key, { key, name }])).values()],
    assets: { 人物资产: cast.map(([, , name]) => [name, sc, '']), 场景资产: [], 道具资产: props.map(name => [name, sc, '']) },
    rows: cast.map(([role_key, , asset]) => ({ sc, scname: '车站', role_key, asset, fit: asset, state: '无', scenes: [], props })),
  }, undefined, true)
}

it('keeps one role across key changes and maps outfits, props and relations to the original identity', () => {
  const previous = breakdown('1-1', [['LIN', '林岚', '林岚'], ['COMPANION', '阿明', '阿明']])
  const [base, friend] = previous.assets
  base.name = '第一集的手工卡名'
  base.prompt = '用户保存的提示词'
  base.productionNote = '已定稿'
  const before = structuredClone(previous)
  const incoming = breakdown('2-1', [['lin', '林岚', '林岚'], ['lin', '林岚', '林岚（制服）'], ['friend', '阿明', '阿明']], ['车票'])
  incoming.characterRelations = [{ from: 'lin', to: 'friend', label: '同伴', sceneId: '2-1', quote: '两人一起离开。' }]
  const { library, added, reviewCount } = appendAnalysisCards(incoming, previous)
  expect(previous).toEqual(before)
  expect({ added, reviewCount }).toEqual({ added: 2, reviewCount: 0 })
  expect(library.cast).toEqual(previous.cast)
  expect(library.assets[0]).toMatchObject({ id: base.id, name: base.name, prompt: base.prompt, productionNote: base.productionNote })
  expect(library.assets[1].id).toBe(friend.id)
  expect(library.assets[2]).toMatchObject({ subjectId: base.subjectId, dependencies: [{ sourceId: base.id }] })
  expect(library.assets[3].usages.map(u => u.roleKey)).toEqual(['LIN', 'LIN', 'COMPANION'])
  expect(library.characterRelations).toMatchObject([{ from: 'LIN', to: 'COMPANION' }])
  const again = appendAnalysisCards(incoming, library)
  expect(again).toMatchObject({ reviewCount: 0, added: 0 })
  expect(again.library).toEqual(library)
})

it('保留同名人物卡的不同年龄原型，避免将后来阶段误接到既有底图', () => {
  const previous = breakdown('1', [['GU', '顾南', '顾南']])
  const incoming = breakdown('2', [['GU', '顾南', '顾南']])
  previous.assets[0].ageStage = '幼年'
  incoming.assets[0].ageStage = '成年'
  const { library, added, reviewCount } = appendAnalysisCards(incoming, previous)
  expect({ added, reviewCount }).toEqual({ added: 1, reviewCount: 1 })
  expect(library.assets[0]).toEqual(previous.assets[0])
  expect(library.assets[1]).toMatchObject({ ageStage: '成年', dependencies: [] })
})

it('retains a new look for an existing person without altering the prior look', () => {
  const previous = breakdown('1', [['GU', '顾南', '顾南']])
  const incoming = breakdown('2', [['gu', '顾南', '顾南（礼服）']])
  const { library, added, reviewCount } = appendAnalysisCards(incoming, previous)
  expect({ added, reviewCount }).toEqual({ added: 1, reviewCount: 0 })
  expect(library.assets[0]).toEqual(previous.assets[0])
  expect(library.assets[1]).toMatchObject({ name: '顾南（礼服）', subjectId: 'role:GU', dependencies: [{ sourceId: previous.assets[0].id }] })
})

it('gives a conflicting key its own subject and keeps new props and their usages available', () => {
  const previous = breakdown('1', [['A', '顾南', '顾南']])
  const incoming = breakdown('2', [['A', '沈青', '沈青']], ['手表'])
  const { library, added, reviewCount } = appendAnalysisCards(incoming, previous)
  const [old, pending, prop] = library.assets
  expect({ added, reviewCount }).toEqual({ added: 2, reviewCount: 1 })
  expect(old).toEqual(previous.assets[0])
  expect(library.cast).toHaveLength(2)
  const key = library.cast![1].key
  expect(key).not.toBe('A')
  expect(pending).toMatchObject({ subjectId: 'role:' + key, dependencies: [],
    identityReview: { originalName: '沈青', candidateIds: [old.id] } })
  expect(prop.usages[0].roleKey).toBe(key)
  expect(prop.identityReview).toBeUndefined()
  const again = appendAnalysisCards(incoming, library)
  expect(again.library).toEqual(library)
  expect(again.reviewCount).toBe(1)
})

it('keeps similarly named extras with distinct numbers separate until reviewed', () => {
  const previous = breakdown('1', [['guard_1', '保安', '保安']])
  const incoming = breakdown('2', [['guard_2', '保安', '保安']])
  const { library } = appendAnalysisCards(incoming, previous)
  const [old, pending] = library.assets
  expect(old).toEqual(previous.assets[0])
  expect(pending.id).not.toBe(old.id)
  expect(pending.canonicalName).not.toBe(old.canonicalName)
  expect(pending.identityReview?.candidateIds).toEqual([old.id])
  const separate = addIdentityRule(library, { kind: 'separate', sourceId: pending.id, targetId: old.id })
  delete separate.assets[1].identityReview
  separate.assets[1].name = '后门保安'
  const retry = appendAnalysisCards(incoming, separate)
  expect(retry.library).toEqual(separate)
  expect(retry.reviewCount).toBe(0)
})

it('keeps multiple possible matches available for review and follows a user merge on the next delivery', () => {
  const previous = breakdown('1', [['jia', '保安', '保安（甲）'], ['yi', '保安', '保安（乙）']])
  const incoming = breakdown('2', [['guard', '保安', '保安（西侧）']])
  const { library, reviewCount } = appendAnalysisCards(incoming, previous)
  expect(reviewCount).toBe(1)
  const [first, second, pending] = library.assets
  expect(pending.identityReview?.candidateIds).toEqual([first.id, second.id])
  const merged = addIdentityRule(library, { kind: 'merge', sourceId: pending.id, targetId: second.id })
  const again = appendAnalysisCards(breakdown('3', [['guard', '保安', '保安（西侧）']]), merged)
  expect(again).toMatchObject({ added: 0, reviewCount: 0 })
  expect(again.library.assets[0]).toEqual(first)
  expect(again.library.assets[1].usages.at(-1)).toMatchObject({ sceneId: '3', roleKey: 'yi' })
  expect(again.library.assets[2].archived).toBe(true)
})

it('reuses a unique manual card and sends a new dependent look to its actual ID', () => {
  const previous = addManualAsset({ version: 1, title: '手工', assets: [], scenes: [] }, { name: '顾南', category: 'character' }, [], '').library
  const incoming = breakdown('2', [['A', '顾南', '顾南'], ['A', '顾南', '顾南（礼服）']])
  const { library, added, reviewCount } = appendAnalysisCards(incoming, previous)
  expect({ added, reviewCount }).toEqual({ added: 1, reviewCount: 0 })
  expect(library.assets[0]).toMatchObject({ id: previous.assets[0].id, subjectId: 'role:A' })
  expect(library.assets[1].dependencies[0]).toMatchObject({ sourceId: previous.assets[0].id, sourceName: '顾南' })
})

it('does not redirect a new prop to an uncertain alias or revive a deleted dependency', () => {
  const previous = breakdown('1', [['A', '沈青', '沈青']], ['旧表'])
  previous.assets[1].referenceAliases = ['手表']
  previous.assets[0].userDeleted = true
  previous.assets[0].archived = true
  const incoming = breakdown('2', [['A', '沈青', '沈青'], ['A', '沈青', '沈青（红衣）']], ['手表'])
  const { library, reviewCount } = appendAnalysisCards(incoming, previous)
  expect(reviewCount).toBe(1)
  const [deleted, watch, look, pending] = library.assets
  expect(deleted).toEqual(previous.assets[0])
  expect(watch).toEqual(previous.assets[1])
  expect(look.dependencies).toEqual([])
  expect(pending.identityReview?.candidateIds).toEqual([watch.id])
})
