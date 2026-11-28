import { describe, expect, it } from 'vitest'
import { applyAudioClassifications } from './audioClassifications'
import { browserProjectAssets } from './useAssetBrowserPool'
import { canvasNodeToAssetRefs, workspaceNodeToAssetRef } from './assetTypes'
import { filterAndSortBrowserAssets } from './assetBrowserModel'
describe('shared project audio pool', () => {
  it('retains the file and its classification after deleting the source node from shots', () => {
    const node = { id: 'n', kind: 'audio' as const, categoryId: 'shots', title: 'Voice', position: { x: 0, y: 0 }, meta: { audioTag: 'music' },
      result: { id: 'r', type: 'audio' as const, url: 'oxlyc-local://asset/p/assets/voice.wav', createdAt: 1 } }
    const file = workspaceNodeToAssetRef({ id: 'f', name: 'voice.wav', kind: 'audio', relativePath: 'assets/voice.wav' }, 'p')!
    const tags = { 'assets/voice.wav': 'voice' as const }
    const before = applyAudioClassifications(browserProjectAssets(canvasNodeToAssetRefs(node), [file], [], 'c'), tags, 'p')
    const after = applyAudioClassifications(browserProjectAssets([], [file], [], 'c'), tags, 'p')
    expect(before).toHaveLength(1)
    expect(after).toHaveLength(1)
    expect(filterAndSortBrowserAssets(after, { tab: 'voice', query: '' })).toHaveLength(1)
    expect(filterAndSortBrowserAssets(before, { tab: 'music', query: '' })).toHaveLength(0)
    expect(applyAudioClassifications(before, { 'assets/voice.wav': null }, 'p')[0].audioTag).toBeUndefined()
    expect(applyAudioClassifications([file], tags, 'other')[0].audioTag).toBeUndefined()
  })
})
