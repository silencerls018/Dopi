import { expect, it } from 'vitest'
import { assetGridRows } from './assetGridRows'
import type { AssetRef } from './assetTypes'
it('gives every audio its own full-width row without losing mixed media ordering', () => {
  const assets = ['image', 'image', 'audio', 'video', 'audio', 'audio'].map((kind, id) => ({ id: String(id), kind } as AssetRef))
  const rows = assetGridRows(assets, 3)
  expect(rows.map(row => row.assets.map(asset => asset.id))).toEqual([['0', '1'], ['2'], ['3'], ['4'], ['5']])
  expect(rows.filter(row => row.audio).every(row => row.assets.length === 1)).toBe(true)
})
