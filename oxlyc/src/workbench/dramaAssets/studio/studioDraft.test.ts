import { expect, it } from 'vitest'
import type { LibraryDocument } from '../librarySession'
import type { DramaAsset } from '../model'
import { StudioDrafts, studioReferenceValid, studioSlot } from './studioDraft'

const lead: DramaAsset = {
  id: 'lead', category: 'character', name: '林岚', sourceName: '林岚', subject: '林岚', subjectId: 'lead',
  variant: '便装', canonicalName: '林岚', prompt: 'portrait', sourcePrompt: 'portrait', scope: '',
  dependencies: [], usages: [], states: [], archived: false, isLead: true,
  statePrompts: [{ label: '出门前', prompt: 'dry' }, { label: '淋雨后', prompt: 'rain' }],
}
const source = { ...lead, id: 'base', variant: '定妆' }
const picture = { mediaKey: 'base', projectId: 'p', url: 'asset://base', name: '底图' }
const next = { ...picture, mediaKey: 'next', url: 'asset://next' }
const selection = {
  reference: { sourceId: null, image: picture, sourceName: picture.name },
  bases: [picture, next], shown: 'candidate',
}
const draft = {
  projectId: 'p', selection,
  parameters: {
    edited: { modelKey: 'image', generationVariantCount: 2, ratio: '4:3' },
    manual: { image: picture.url, key: 'ratio' },
  },
}

it('按项目、造型和状态名找回选图与出图设置，状态调序不会串用', () => {
  const book = new StudioDrafts()
  const slot = studioSlot(lead, 1)
  book.remember(slot, draft)
  expect(book.read('q', slot)).toBeUndefined()
  expect(book.read('p', studioSlot(lead))).toBeUndefined()
  expect(book.read('p', studioSlot(source, 1))).toBeUndefined()
  const reordered = { ...lead, statePrompts: lead.statePrompts?.slice().reverse() }
  book.retain([reordered])
  expect(book.read('p', studioSlot(reordered))).toEqual(draft)
  expect(book.read('p', studioSlot(reordered, 1))).toBeUndefined()
  expect(new StudioDrafts().read('p', slot)).toBeUndefined()
})

it('只保留手动设置，不把恢复默认之后的自动画幅当成用户选择', () => {
  const book = new StudioDrafts()
  const slot = studioSlot(lead, 1)
  book.remember(slot, draft)
  book.remember(slot, { ...draft, selection: {}, parameters: { edited: draft.parameters.edited, manual: undefined } })
  expect(book.read('p', slot)?.parameters.manual).toBeUndefined()
  expect(book.read('p', slot)?.selection.reference).toBeUndefined()
  expect(book.read('p', slot)?.parameters.edited).toEqual(draft.parameters.edited)
})

it('在其他视图删除状态、角色、改变身份后重新加入同名资产，不复用原草稿', () => {
  const slot = studioSlot(lead, 1)
  for (const assets of [[], [{ ...lead, archived: true }], [{ ...lead, userDeleted: true as const }],
    [{ ...lead, statePrompts: lead.statePrompts?.slice(0, 1) }], [{ ...lead, subjectId: 'other' }]]) {
    const book = new StudioDrafts()
    book.remember(slot, draft)
    book.retain(assets)
    book.retain([lead])
    expect(book.read('p', slot)).toBeUndefined()
  }
})

it('本次指定的其他角色底图被替换或删除时必须重新确认，按此图修改只认该角色的真实版本', () => {
  const doc: LibraryDocument = {
    version: 1, layout: {}, library: { version: 1, title: '剧本', assets: [lead, source], scenes: [] },
    generation: {
      [source.id]: { status: 'ready', selected: picture, history: [picture] },
      [lead.id]: { status: 'ready', selected: next, history: [picture, next] },
    },
  }
  const pin = { ...selection.reference, sourceId: source.id }
  const own = { ...pin, sourceId: lead.id, ownVersion: true as const }
  expect(studioReferenceValid('p', lead, doc, selection.reference)).toBe(true)
  expect(studioReferenceValid('q', lead, doc, selection.reference)).toBe(false)
  expect(studioReferenceValid('p', lead, doc, pin)).toBe(true)
  doc.generation[source.id].selected = next
  expect(studioReferenceValid('p', lead, doc, pin)).toBe(false)
  doc.generation[source.id].selected = picture
  doc.library.assets = [lead]
  expect(studioReferenceValid('p', lead, doc, pin)).toBe(false)
  expect(studioReferenceValid('p', lead, doc, own)).toBe(true)
  doc.generation[lead.id].history = [next]
  expect(studioReferenceValid('p', lead, doc, own)).toBe(false)
})
