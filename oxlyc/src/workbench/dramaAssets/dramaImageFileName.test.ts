import { describe, expect, it } from 'vitest'
import { buildOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import { dramaImageFileName } from './dramaImageFileName'
import type { LibraryDocument } from './librarySession'
import { importDramaMasterTable } from './model'

const projectId = 'drama-files'
const ref = (hex: string) => {
  const mediaKey = '.oxlyc/drama-media/' + hex.repeat(64) + '.png'
  return { projectId, mediaKey, url: buildOxlycLocalAssetUrl(projectId, mediaKey), name: hex + '.png' }
}
const shared = ref('a'), alternative = ref('b')
const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [], assets: {
  人物资产: [], 场景资产: [], 道具资产: [['衣箱', '', '衣箱'], ['徽章.B · 旧版', '', '铜质徽章'], ['徽章.B · 旧版-1', '', '备用徽章']],
} })
const [trunk, badge] = library.assets
const doc: LibraryDocument = { version: 1, library, layout: {}, generation: {
  [trunk.id]: { status: 'ready', selected: shared, history: [shared] },
  [badge.id]: { status: 'ready', selected: alternative, history: [alternative, shared] },
} }
const file = { projectId, relativePath: shared.mediaKey }

describe('asset source file names', () => {
  it('uses the clicked owner and its saved version number for shared image bytes', () => {
    expect(dramaImageFileName(doc, file, { url: shared.url, label: '定稿图', assetId: trunk.id })).toBe(trunk.name)
    expect(dramaImageFileName(doc, file, { url: shared.url, label: '候选图', assetId: badge.id })).toBe('徽章.B · 旧版-2')
  })
  it('resolves a reference by its source name, preserving punctuation and excluding UI status', () => {
    expect(dramaImageFileName(doc, file, { url: shared.url, label: '徽章.B · 旧版 · 参考图', sourceName: badge.name })).toBe('徽章.B · 旧版-2')
    const outfit = ref('c')
    expect(dramaImageFileName(doc, { projectId, relativePath: outfit.mediaKey }, {
      url: outfit.url, label: '秋.F · 原稿 · 服装参考图', sourceName: '秋.F · 原稿',
    })).toBe('秋.F · 原稿')
  })
})
