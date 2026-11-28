import { expect, it } from 'vitest'
import { orderBoardAssets } from './assetBoardOrder'
import type { DramaAsset } from './model'

it('sorts by natural name or earliest script scene without changing the project asset order', () => {
  const scenes = ['1-1', '1-2', '1-10'].map(id => ({ id, name: id, fragments: [] }))
  function asset(name: string, uses: string[]): DramaAsset {
    return {
      id: name, name, canonicalName: name, category: 'prop', prompt: '', sourcePrompt: '', sourceName: name,
      subject: name, subjectId: name, variant: '', scope: '', isLead: false, dependencies: [], states: [], archived: false,
      usages: uses.map(sceneId => ({ sceneId, sceneName: '', fragment: '', roleKey: '', roleName: '', fit: '', state: '' })),
    }
  }
  const ten = asset('道具10', ['1-10', '1-1'])
  const two = asset('道具2', ['1-2'])
  const one = asset('道具1', [])
  const assets = [two, one, ten]
  expect(orderBoardAssets(assets, scenes, 'name')).toEqual([one, two, ten])
  expect(orderBoardAssets(assets, scenes, 'appearance')).toEqual([ten, two, one])
  expect(orderBoardAssets(assets, scenes, 'script')).toEqual([two, one, ten])
})
