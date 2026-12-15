import { expect, it } from 'vitest'
import { buildCharacterGraph, characterGraphPortrait } from './characterGraph'
import { importDramaMasterTable } from './model'
import type { LibraryDocument } from './librarySession'
import { addIdentityRule, identityUsageKey } from './identity'

const raw = {
  meta: { title: '站台' },
  roles: [{ key: 'a', name: '林岚', type: '主角' }, { key: 'b', name: '林岚', type: '配角' }],
  scene_index: [{ sc: '01', scname: '到站' }, { sc: '02', scname: '下车' }],
  rows: [['01', 'a', '林岚（雨衣）'], ['02', 'a', '林岚（礼服）'], ['01', 'b', '另一位林岚']].map(([sc, role_key, asset]) =>
    ({ sc, scname: sc === '01' ? '到站' : '下车', role_key, asset, scenes: [], props: [], state: '无', fit: asset })),
  assets: { 人物资产: [['林岚（雨衣）', '01', '雨衣'], ['林岚（礼服）', '02', '礼服'], ['另一位林岚', '01', '便装']], 场景资产: [], 道具资产: [] },
}
const document = (): LibraryDocument => ({ version: 1, layout: {}, generation: {}, library: importDramaMasterTable(raw) })
const image = (name: string) => ({ name, url: 'project-image:' + name, projectId: 'project', mediaKey: name })
const scope = (doc: LibraryDocument, key = 'a', scene = '') =>
  characterGraphPortrait(buildCharacterGraph(undefined, doc.library, undefined, doc).assetsByRole.get(key), scene)

it('keeps candidates, provisional images and approved images distinct across scenes and generations', () => {
  const doc = document()
  const [rain, suit, guest] = doc.library.assets
  const candidate = image('candidate'), chosen = image('approved'), temporary = image('temporary')
  doc.generation[rain.id] = { status: 'review', history: [candidate] }
  doc.generation[suit.id] = { status: 'ready', selected: chosen, history: [chosen] }
  expect(scope(doc)).toMatchObject({ id: suit.id, finalImageUrl: chosen.url, hasFinal: true, inLibrary: true })
  expect(scope(doc, 'a', '01')).toMatchObject({ id: rain.id, status: 'review', hasFinal: false })
  expect(scope(doc, 'b')).toMatchObject({ id: guest.id, hasFinal: false })
  expect(scope(doc, 'a', '03')).toBeUndefined()
  for (const status of ['running', 'failed', 'recoverable'] as const) {
    doc.generation[suit.id] = { status, selected: chosen, provisional: temporary, history: [] }
    expect(scope(doc)).toMatchObject({ id: suit.id, status, finalImageUrl: chosen.url, finalImageLabel: '定稿图', hasFinal: true })
  }
  doc.generation[suit.id] = { status: 'ready', selected: chosen, provisional: temporary, history: [], turnaroundSources: { approved: 'source' } }
  expect(scope(doc)).toMatchObject({ status: 'turnaround', finalImageUrl: chosen.url, finalImageLabel: '正式三视图' })
  doc.generation[suit.id] = { status: 'review', provisional: temporary, history: [] }
  expect(scope(doc, 'a', '02')).toMatchObject({ hasFinal: false, finalImageUrl: undefined, status: 'provisional' })
})

it('reports the representative outfit’s own state and never infers approval from a stale ready receipt', () => {
  const doc = document()
  const [rain, suit] = doc.library.assets
  doc.generation[rain.id] = { status: 'ready', selected: { ...image('missing'), url: '' }, history: [] }
  expect(scope(doc, 'a', '01')).toMatchObject({ hasFinal: false, status: 'idle' })
  doc.generation[suit.id] = { status: 'review', history: [image('suit')] }
  expect(scope(doc)).toMatchObject({ id: suit.id, status: 'review' })
  doc.generation[rain.id] = { status: 'running', history: [] }
  expect(scope(doc)).toMatchObject({ id: rain.id, status: 'running' })
  doc.generation[suit.id] = { status: 'ready', selected: image('suit'), history: [] }
  expect(scope(doc)).toMatchObject({ id: suit.id, status: 'ready' })
  doc.generation[rain.id] = { status: 'failed', selected: image('rain'), history: [] }
  expect(scope(doc)).toMatchObject({ id: suit.id, status: 'ready' })
  expect(scope(doc, 'a', '01')).toMatchObject({ id: rain.id, hasFinal: true, status: 'failed' })
})

it('joins a draft to current active cards using verified roles and identifiers, including explicit aliases and historical IDs', () => {
  const doc = document()
  const [rain, suit, guest] = doc.library.assets
  const draft = importDramaMasterTable(raw)
  rain.id = 'old-asset-id'
  rain.name = '用户改名的雨衣'
  rain.referenceAliases = [rain.canonicalName]
  rain.canonicalName = '标准雨衣'
  doc.generation[rain.id] = { status: 'ready', selected: image('rain'), history: [] }
  doc.generation[suit.id] = { status: 'ready', selected: image('suit'), history: [] }
  suit.archived = true
  const graph = buildCharacterGraph(raw, draft, undefined, doc)
  expect(characterGraphPortrait(graph.assetsByRole.get('a'), '01')).toMatchObject({ id: rain.id, name: rain.name, finalImageUrl: image('rain').url })
  expect(characterGraphPortrait(graph.assetsByRole.get('a'), '02')).toMatchObject({ hasFinal: false, inLibrary: false })
  expect(characterGraphPortrait(graph.assetsByRole.get('b'))).toMatchObject({ id: guest.id, hasFinal: false })
  const unrelated = { ...raw, roles: [{ key: 'a', name: '另一个人', type: '' }], rows: [raw.rows[0]] }
  const scoped = buildCharacterGraph(unrelated, importDramaMasterTable(unrelated), undefined, doc)
  expect(characterGraphPortrait(scoped.assetsByRole.get('a'))).toMatchObject({ inLibrary: false, hasFinal: false })
})

it('resolves old role-less cards only when evidence or an unambiguous cast name supports ownership', () => {
  const doc = document()
  const [rain] = doc.library.assets
  doc.library.assets = [rain]
  rain.subjectId = ''
  rain.usages = []
  doc.generation[rain.id] = { status: 'ready', selected: image('rain'), history: [] }
  expect(scope(doc)).toBeUndefined() // Two cast members are named 林岚.
  const byEvidence = buildCharacterGraph(raw, doc.library, undefined, doc)
  expect(characterGraphPortrait(byEvidence.assetsByRole.get('a'), '01')).toMatchObject({ id: rain.id, hasFinal: true })
  expect(byEvidence.assetsByRole.get('b')).toBeUndefined()
  doc.library.cast = [raw.roles[0]]
  expect(scope(doc)).toMatchObject({ id: rain.id, finalImageUrl: image('rain').url })
  const shared = { ...raw, rows: [...raw.rows, { ...raw.rows[0], role_key: 'b' }] }
  expect(buildCharacterGraph(shared, doc.library, undefined, doc).assetsByRole.size).toBe(0)
})

it('keeps an imported analysis tied to the current split costume in its scene', () => {
  const doc = document()
  const [rain] = doc.library.assets
  doc.library = addIdentityRule(doc.library, { kind: 'split', sourceId: rain.id, targetId: 'wet-look', name: '雨衣（湿透）',
    editPrompt: '外套淋湿', uses: [identityUsageKey(rain.usages[0])] })
  doc.generation[rain.id] = { status: 'ready', selected: image('dry'), history: [] }
  doc.generation['wet-look'] = { status: 'ready', selected: image('wet'), history: [] }
  const imported = importDramaMasterTable(raw, doc.library, true)
  const project = buildCharacterGraph(raw, doc.library, undefined, doc)
  const task = buildCharacterGraph(raw, imported, undefined, doc)
  for (const graph of [project, task]) {
    expect(characterGraphPortrait(graph.assetsByRole.get('a'), '01')).toMatchObject({ id: 'wet-look', finalImageUrl: image('wet').url })
    expect(graph.assetsByRole.get('a')?.find(asset => asset.id === rain.id)?.sceneIds.has('01')).toBe(false)
  }
})
