import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { AssetBoard, type AssetWritingSelection } from './AssetBoard'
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
