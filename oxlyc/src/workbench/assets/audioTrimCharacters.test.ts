import { expect, it } from 'vitest'
import { addManualAsset } from '../../../electron/shared/drama/sceneSupplements'
import type { LibraryDocument } from '../dramaAssets/librarySession'
import { audioTrimCharacters, characterVoiceName } from './audioTrimCharacters'

it('offers one name for manual looks and same-name characters even before any image exists', () => {
  const base = addManualAsset({ version: 1, title: '项目', scenes: [], assets: [] }, { category: 'character', name: '守卫' }, [], '')
  const { library } = addManualAsset(base.library, {
    category: 'character', name: '守卫（执勤）', variant: '执勤', lookKind: 'state', lookOfId: base.assetId,
  }, [], '')
  const doc: LibraryDocument = { version: 1, generation: {}, library, layout: {} }
  library.assets.push({ ...library.assets[0], id: 'another', subjectId: 'role:second' })
  expect(audioTrimCharacters(doc)).toEqual(['守卫'])
  library.assets.forEach(asset => { asset.archived = true })
  expect(audioTrimCharacters(doc)).toEqual([])
})

it('keeps a usable stem and the complete voice suffix within the trim name limit', () => {
  expect(characterVoiceName('张冬曦', '音色')).toBe('张冬曦音色')
  expect(characterVoiceName('林岚 ／ 阿岚', '音色')).toBe('林岚音色')
  expect(characterVoiceName('Robin:  Lane', ' Voice')).toBe('Robin_ Lane Voice')
  expect(characterVoiceName('林'.repeat(87) + '🌿', '音色')).toBe('林'.repeat(87) + '音色')
})
