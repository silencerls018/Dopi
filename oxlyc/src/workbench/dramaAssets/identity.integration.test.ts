import { describe, expect, it } from 'vitest'
import { importDramaMasterTable } from './model'
import { identityUsageKey } from './identity'
import { changeLibraryIdentity } from './identityDocument'
import { renderDramaReportHtml } from './reportExport'
import { dramaTurnaroundBase, effectiveDramaImage } from '../../../electron/shared/drama/imageVersions'
import type { LibraryDocument } from './librarySession'

const source = {
  meta: { title: '车站 <试映>', todos: ['确认票面'] },
  roles: [], rows: [],
  assets: { 人物资产: [], 场景资产: [], 道具资产: [['红票', '', '红色车票'], ['纸票', '', '纸质票根']] },
  scene_index: [
    { sc: '1-1', scname: '入站', props: ['红票'] },
    { sc: '1-2', scname: '验票', props: ['纸票'] },
    { sc: '1-5', scname: '雨后', props: ['红票'] },
  ],
}

function setup(): LibraryDocument {
  return { version: 1, library: importDramaMasterTable(source), layout: {}, generation: {} }
}

describe('项目资产身份与总表', () => {
  it('preserves the underlying portrait when merging into a provisional card and when splitting a new look', () => {
    const doc = setup()
    const [target, other] = doc.library.assets
    const image = (name: string) => ({ projectId: 'p', url: 'oxlyc-local://asset/p/' + name, mediaKey: name, name })
    const [base, sheet, interim] = ['base', 'sheet', 'interim'].map(image)
    doc.generation[other.id] = { status: 'ready', selected: sheet, history: [sheet, base], turnaroundSources: { sheet: 'base' } }
    doc.generation[target.id] = { status: 'review', provisional: interim, history: [interim] }
    const merged = changeLibraryIdentity(doc, { kind: 'merge', sourceId: other.id, targetId: target.id })
    expect(effectiveDramaImage(merged.generation[target.id])).toEqual(sheet)
    expect(dramaTurnaroundBase(merged.generation[target.id])).toEqual(base)
    const split = changeLibraryIdentity(merged, { kind: 'split', sourceId: target.id, targetId: 'new-look', name: '独立造型',
      editPrompt: '修改外观', uses: [identityUsageKey(target.usages[0])] })
    expect(dramaTurnaroundBase(split.generation[target.id])).toBe(base)
    expect(split.library.assets.find(asset => asset.id === 'new-look')?.dependencies[0]?.sourceId).toBe(target.id)
    expect(split.generation['new-look']).toBeUndefined()
  })
  it('retains a confirmed merge, original image and all three uses after reimport', () => {
    const doc = setup()
    const [target, other] = doc.library.assets
    const photo = { projectId: 'p', url: 'oxlyc-local://asset/p/image.png', mediaKey: 'image.png', name: '票据' }
    doc.generation[other.id] = { status: 'ready', selected: photo, history: [photo] }
    const merged = changeLibraryIdentity(doc, { kind: 'merge', sourceId: other.id, targetId: target.id })
    expect(merged.generation[target.id].selected).toEqual(photo)
    const again = importDramaMasterTable(source, merged.library)
    expect(again.assets.filter(a => !a.archived)).toHaveLength(1)
    expect(new Set(again.assets.find(a => a.id === target.id)!.usages.map(u => u.sceneId))).toEqual(new Set(['1-1','1-2','1-5']))
  })
  it('splits one use into a variant that depends on the original, even after reimport', () => {
    const doc = setup()
    const ticket = doc.library.assets[0]
    const split = changeLibraryIdentity(doc, { kind: 'split', sourceId: ticket.id, targetId: 'wet-ticket', name: '湿车票', editPrompt: '打湿图1的票面', uses: [identityUsageKey(ticket.usages[1])] })
    const library = importDramaMasterTable(source, split.library)
    const variant = library.assets.find(a => a.id === 'wet-ticket')!
    expect(variant.usages.map(u => u.sceneId)).toEqual(['1-5'])
    expect(variant.dependencies[0].sourceId).toBe(ticket.id)
    expect(library.assets.find(a=>a.id===ticket.id)!.usages.map(u=>u.sceneId)).toEqual(['1-1'])
    const html=renderDramaReportHtml({ ...split,library })
    expect(html).toContain('打湿图1的票面')
    expect(html).toContain('车站 &lt;试映&gt;')
    expect(html).toContain('确认票面')
  })
})
