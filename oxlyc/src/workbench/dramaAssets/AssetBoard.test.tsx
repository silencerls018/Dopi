import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { getUiTextLocale, setUiTextLocale } from '../../../electron/i18n/uiText'
import { AssetBoard, type AssetWritingSelection } from './AssetBoard'
import { OverviewSelectionBar } from './OverviewSelectionBar'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'

const first: DramaAsset = {
  id: 'base', name: '安琪', canonicalName: '安琪', sourceName: '安琪', category: 'character',
  subjectId: 'role-a', subject: '安琪', variant: '工作服', prompt: '浅蓝色工作服', sourcePrompt: '工作服',
  isLead: false, archived: false, dependencies: [], states: [], usages: [], scope: '',
}
const second: DramaAsset = {
  ...first, id: 'evening', name: '安琪（晚装）', variant: '晚装', prompt: '礼服', sourcePrompt: '礼服',
  dependencies: [{ sourceId: first.id, sourceName: first.name, editPrompt: '' }],
}
const place: DramaAsset = {
  ...first, id: 'street', name: '小巷（黄昏）', category: 'scene', variant: '黄昏', prompt: '', sourcePrompt: '',
}
const version = { asset: place, label: '黄昏', sceneIds: ['1-4', '1-5', '2-2'], evidence: [] }
const sceneVersions = new Map([[place.id, { version, group: { id: 'location', name: '小巷', versions: [version] } }]])
const doc: LibraryDocument = {
  version: 1, layout: {}, generation: {}, library: { version: 1, title: '黄昏', scenes: [], assets: [first, second, place] },
}
function render(writingSelection?: AssetWritingSelection) {
  return renderToStaticMarkup(<AssetBoard doc={doc} visible={doc.library.assets} sceneVersions={sceneVersions} grouped
    selected={first.id} filtered={false} onInspect={vi.fn()} onPreview={vi.fn()} onScene={vi.fn()}
    openReport={vi.fn()} onRemoveReport={vi.fn()} onClearFilters={vi.fn()} writingSelection={writingSelection} />)
}

it('offers one checkbox per look and location version, independent of ordinary card focus', () => {
  const html = render({ ids: new Set([second.id, place.id]), onToggle: vi.fn() })
  const choices = html.match(/<input[^>]+type="checkbox"[^>]*>/g)
  expect(choices).toHaveLength(3)
  expect(choices?.[0]).toContain('安琪 · 工作服')
  expect(choices?.[0]).toContain('曾编辑')
  expect(choices?.[0]).not.toContain('checked=')
  expect(choices?.[1]).toContain('安琪（晚装）')
  expect(choices?.[1]).toContain('缺词')
  expect(choices?.[1]).toContain('checked=')
  expect(choices?.[2]).toContain('小巷 · 黄昏')
  expect(choices?.[2]).toContain('checked=')
  expect(html).toContain('1-4、1-5 等 3 场')
  expect(html).not.toMatch(/<button|drama-report-card|data-drama-preview-asset|is-selected/)
})

it('preserves checked items when locked, and restores the normal board outside selection mode', () => {
  const frozen = render({ ids: new Set([first.id]), onToggle: vi.fn(), disabled: true })
  expect(frozen.match(/disabled=""/g)).toHaveLength(3)
  expect(frozen.match(/checked=""/g)).toHaveLength(1)
  const normal = render()
  expect(normal).toContain('drama-report-card')
  expect(normal).toContain('drama-card is-selected')
  expect(normal).toContain('查看 小巷 · 黄昏')
  expect(normal).not.toContain('type="checkbox"')
})

it('localizes scene summaries and version counts while preserving scene names and selections', () => {
  const previous = getUiTextLocale()
  try {
    setUiTextLocale('en')
    const choice = render({ ids: new Set([place.id]), onToggle: vi.fn() })
    expect(choice).toContain('Scenes 1-4, 1-5 and more · 3 total')
    expect(choice).toContain('小巷 · 黄昏')
    expect(choice.match(/checked=""/g)).toHaveLength(1)
    expect(render()).toContain('1 version in project')
  } finally {
    setUiTextLocale(previous)
  }
})

it('keeps one path to each dossier, plus per-image and per-asset prompts in the overview', () => {
  const image = { name: 'portrait', mediaKey: 'photo', projectId: 'project', url: 'test://portrait' }
  const library: LibraryDocument = { ...doc, generation: {
    base: { status: 'ready', history: [], selected: image, editedPrompts: { photo: { prompt: '白衣' } } },
  } }
  const overview = (batchSelection?: AssetWritingSelection) => renderToStaticMarkup(<AssetBoard
    doc={library} visible={library.library.assets} sceneVersions={sceneVersions} grouped selected={first.id} filtered={false}
    onInspect={vi.fn()} onOpenDetail={vi.fn()} onPreview={vi.fn()} onScene={vi.fn()} batchSelection={batchSelection}
    openReport={vi.fn()} onRemoveReport={vi.fn()} onClearFilters={vi.fn()} />)
  const ordinary = overview()
  expect(ordinary.match(/data-open-detail="true"/g)).toHaveLength(3)
  expect(ordinary).toContain('查看 安琪 · 工作服')
  expect(ordinary).toContain('资产提示词 · 安琪')
  expect(ordinary).toContain('查看 安琪 的图片提示词')
  expect(ordinary).toContain('打开全屏总表')
  expect(ordinary).not.toMatch(/管理资产|type="checkbox"/)
  const selecting = overview({ ids: new Set([place.id]), onToggle: vi.fn() })
  expect(selecting.match(/type="checkbox"/g)).toHaveLength(3)
  expect(selecting.match(/checked=""/g)).toHaveLength(1)
  expect(selecting).toContain('data-drama-preview-src="test://portrait"')
  expect(selecting).toContain('已定稿')
  expect(selecting).toContain('缺词')
  expect(selecting).not.toMatch(/drama-report-card|<button|is-selected|data-open-detail=/)
})

it('enables only applicable batch actions and distinguishes a filtered selection from the whole project', () => {
  const bar = (visible: DramaAsset[], selected: DramaAsset[], missingCount = 0, hasCandidates = false) =>
    renderToStaticMarkup(<OverviewSelectionBar visible={visible} selected={selected} missingCount={missingCount}
      hasCandidates={hasCandidates} wholeProject={selected.length === doc.library.assets.length}
      onChange={vi.fn()} onWrite={vi.fn()} onGenerate={vi.fn()} onReview={vi.fn()} onClose={vi.fn()} />)
  const empty = bar([first, second], [])
  expect(empty.match(/disabled=""/g)).toHaveLength(3)
  expect(empty).toContain('全选筛选结果')
  expect(empty).not.toContain('清空选择')
  const single = bar([first, second], [first], 0, true)
  expect(single).toContain('仅处理已选 1 项')
  expect(single.match(/disabled=""/g)).toHaveLength(1)
  const allResults = bar([first, second], [first, second], 1, true)
  expect(allResults).toContain('清空选择')
  expect(allResults).toContain('补缺图 (1)')
  expect(allResults).not.toMatch(/disabled=|全选筛选结果|生成全剧缺失素材/)
  const allProject = bar(doc.library.assets, doc.library.assets, 2)
  expect(allProject).toContain('生成全剧缺失素材 (2)')
  expect(allProject.match(/disabled=""/g)).toHaveLength(1)
})
