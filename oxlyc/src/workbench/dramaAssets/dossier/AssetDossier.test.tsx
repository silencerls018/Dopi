import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { LibraryDocument, LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import { AssetDossier } from './AssetDossier'
import { buildDossierCatalog, characterRows, dossierFilter, dossierFocus, matchDossierVersions } from './dossierCatalog'

function card(id: string, variant: string, data: Partial<DramaAsset> = {}): DramaAsset {
  const name = '徐晴（' + variant + '）'
  return {
    id, name, variant, sourceName: name, canonicalName: name, subject: '徐晴', subjectId: 'role:hero',
    category: 'character', isLead: false, archived: false, states: [], scope: '', dependencies: [],
    usages: [], prompt: '', sourcePrompt: '', ...data,
  }
}

const dress = card('dress', '宴会礼服', {
  dependencies: [{ sourceId: 'adult', sourceName: '成年', editKind: 'wardrobe', editPrompt: '换上礼服' }],
  states: [{ label: '受伤', scenes: ['1-10'] }, { label: '舞会', scenes: ['1-1'] }],
  statePrompts: [{ label: '舞会', prompt: '出席舞会' }, { label: '受伤', prompt: '手臂受伤' }],
})
const selected = { url: 'asset://dress', name: '角色', projectId: 'test', mediaKey: 'file' }
const doc: LibraryDocument = {
  version: 1, generation: { dress: { status: 'ready', selected, history: [] } }, layout: {},
  library: {
    title: '案卷', version: 1,
    cast: [
      { key: 'hero', name: '徐晴', faction: '摄影部', type: '主演', identityFeatures: '左眉有痣' },
      { key: 'friend', name: '同学', faction: '摄影部', type: '配角' },
      { key: 'shared', name: '徐晴', type: '其他' },
    ],
    scenes: [{ id: '1-1', name: '舞厅', fragments: [] }, { id: '1-10', name: '门口', fragments: [] }],
    characterRelations: [{ from: 'hero', to: 'friend', label: '伙伴', sceneId: '1-1', quote: '这是我的伙伴。' }],
    supplements: [{ category: 'character', name: '淋雨', sceneId: null, assetId: 'rain', lookOfId: 'dress', lookKind: 'state' }],
    assets: [
      card('young', '校服', { ageStage: '少年' }),
      card('rain', '淋雨', { dependencies: [{ sourceId: 'dress', sourceName: '礼服', editPrompt: '头发打湿' }] }),
      dress,
      card('adult', '便装', { ageStage: '成年' }),
      card('retired', '弃用造型', { archived: true }),
      card('friend', '学生', { subjectId: 'role:friend', subject: '同学' }),
      card('namesake', '大衣', { subjectId: 'role:shared', states: [{ label: '摔倒', scenes: ['1-10'] }] }),
      card('street', '夜', { category: 'scene', subjectId: 'street', subject: '小街' }),
      card('street-day', '日', { category: 'scene', subjectId: 'street', subject: '小街' }),
      card('bag', '黄色', { category: 'prop', subjectId: 'bag', subject: '书包', name: '书包',
        states: [{ label: '空', scenes: ['1-1'] }] }),
      card('bow', '蓝色', { category: 'prop', subjectId: 'bow', subject: '领结', canonicalName: '蓝色领结',
        propProduction: { decision: 'integrated', reason: '衣物配件', status: 'review', hostId: 'dress' } }),
    ],
  },
}

it('groups by established identity and stage, keeping a manual state with its own outfit', () => {
  const catalog = buildDossierCatalog(doc)
  expect(catalog.categories.character.map(entry => entry.name)).toEqual(['徐晴', '同学', '徐晴'])
  expect(catalog.byAsset.has('retired')).toBe(false)
  const rows = characterRows(catalog.byAsset.get('rain')!)
  expect([...rows.stages.keys()]).toEqual(['少年', '成年'])
  expect(rows.base.asset.id).toBe('adult')
  expect(rows.outfit.asset.id).toBe('dress')
  expect(rows.outfits.map(v => v.label)).toEqual(['宴会礼服', '便装'])
  expect(rows.states.map(v => v.label)).toEqual(['淋雨'])
  expect(catalog.byAsset.get('dress')?.version.features).toBe('左眉有痣')
  expect(catalog.categories.scene).toHaveLength(1)
  expect(catalog.categories.scene[0].versions.map(v => v.label)).toEqual(['夜', '日'])
})

it('filters exact scene numbers, including full-width input, without conflating 1-1 with 1-10', () => {
  const { categories, scenes, byScene } = buildDossierCatalog(doc)
  const filter = dossierFilter(categories.character, scenes)
  expect(filter.name).toBe('阵营')
  expect(matchDossierVersions(categories.character[0], filter.name, '摄影部', '１－１').map(v => v.label)).toEqual(['宴会礼服'])
  expect(matchDossierVersions(categories.character[2], filter.name, '', '1-1')).toEqual([])
  expect(matchDossierVersions(categories.character[0], filter.name, '', '舞会')).toHaveLength(1)
  expect(matchDossierVersions(categories.character[2], filter.name, '摄影部', '')).toEqual([])
  expect(byScene.get('1-1')?.map(item => item.version.asset.id)).toEqual(['dress', 'bag'])
  const dressVersion = byScene.get('1-1')![0].version
  expect(dossierFocus(dressVersion, '1-10')).toEqual({ scene: '1-10', promptLabel: '受伤' })
  expect(dossierFocus(dressVersion, '受伤').promptLabel).toBe('受伤')
})

function render(document: LibraryDocument, selectedId?: string) {
  const body = vi.fn((asset: DramaAsset, index?: number) => asset.statePrompts?.[index ?? 0].prompt || asset.name)
  const html = renderToStaticMarkup(<AssetDossier session={{ projectId: 'test' } as LibrarySession}
    doc={document} selectedId={selectedId} onAdd={vi.fn()} onSelect={vi.fn()} onManage={vi.fn()}
    onRelations={vi.fn()} renderBody={body} />)
  return { html, body }
}

it('shows the actual thumbnail, current writing state, linked peers and a naturally ordered scene picker', () => {
  const { html, body } = render(doc, 'dress')
  expect(html).toContain('data-drama-preview-src="asset://dress"')
  expect(html).toContain('手动添加资产')
  expect(html).toContain('添加服装')
  expect(html).toContain('添加状态')
  expect(html).toContain('受伤')
  expect(html).toContain('出席舞会')
  expect(html).toContain('人物关系')
  expect(html).toContain('>同学</button>')
  expect(html).not.toContain('伙伴')
  expect(html).toContain('蓝色领结<span>随图制作')
  expect(html).toContain('书包')
  expect(html).toMatch(/1-1 · 舞厅.*1-10 · 门口/)
  expect(html).not.toContain('弃用造型')
  expect(body).toHaveBeenCalledWith(dress, 0)
})

it('shows a compact shortcut per person, preserving distinct namesakes and asset dependencies', () => {
  const peers = Array.from({ length: 5 }, (_, i) => ({
    key: 'extra-' + i, name: '访客' + i, type: '配角',
  }))
  const { html } = render({
    ...doc,
    library: {
      ...doc.library,
      cast: [...doc.library.cast!, ...peers],
      characterRelations: [
        ...doc.library.characterRelations!,
        { from: 'friend', to: 'hero', sceneId: '1-10', label: '送书包', quote: '还给你。' },
        { from: 'hero', to: 'friend', sceneId: '1-1', label: '道谢', quote: '多谢。' },
        { from: 'shared', to: 'hero', sceneId: '1-1', label: '相认', quote: '我们同名。', direction: 'mutual' },
        ...peers.map(peer => ({ from: peer.key, to: 'hero', sceneId: '1-1', label: '问路', quote: '怎么走？' })),
      ],
      assets: doc.library.assets.map(asset => asset === dress
        ? { ...asset, dependencies: [...asset.dependencies, { sourceId: 'bag', sourceName: '书包', editPrompt: '背书包' }] }
        : asset),
    },
  }, 'dress')
  const footer = html.slice(html.indexOf('<footer'))
  expect(footer.match(/class="dd-peer"/g)).toHaveLength(4)
  expect(footer.match(/>同学<\/button>/g)).toHaveLength(1)
  expect(footer).toContain('>徐晴</button>')
  expect(footer).toContain('全部 7 人')
  expect(footer).not.toMatch(/伙伴|道谢|送书包|问路|还给你|多谢|←|→|↔/)
  expect(footer).toContain('书包<span>参考图')
  expect(footer).toContain('蓝色领结<span>随图制作')
})

it('keeps prompt-only assets usable and offers manual creation when the production list is empty', () => {
  const single = card('plain', '外套', { prompt: '外套，灰色' })
  const { html, body } = render({ ...doc, library: { version: 1, title: '', assets: [single], scenes: [] } }, 'removed')
  expect(html).not.toMatch(/年龄阶段|识别特征|关系与关联|人物关系|阵营/)
  expect(body).toHaveBeenCalledWith(single, 0)
  expect(render({ ...doc, library: { ...doc.library, assets: [] } }).html).toContain('手动添加资产')
})
