import { describe, expect, it } from 'vitest'
import { buildDramaCardReference, decodePromptMentionUrl, parseDramaCardReference } from './cardReference'

describe('legacy library card mentions', () => {
  const name = '五年前（闪回／监控 12%）'
  const assetId = 'drama-scene-' + encodeURIComponent(name)
  const url = 'oxlyc-local://asset/p/' + assetId
  it('round-trips stable card IDs independently of the displayed name and the old file convention', () => {
    const card = buildDramaCardReference('项目 1', assetId, '重命名后的冰场')
    for (const payload of [card, encodeURIComponent(card)]) {
      expect(parseDramaCardReference(payload)).toEqual({ projectId: '项目 1', assetId, name: '重命名后的冰场' })
    }
    expect(parseDramaCardReference(buildDramaCardReference('p', assetId))?.name).toBe(name)
    const opaqueId = 'split/variant#1-100%'
    expect(parseDramaCardReference(buildDramaCardReference('p', opaqueId, '人物 [1]'))).toEqual({
      projectId: 'p', assetId: opaqueId, name: '人物 [1]',
    })
  })
  it('retains the card ID in raw and encoded markers', () => {
    for (const input of [url, encodeURIComponent(url)]) {
      expect(decodePromptMentionUrl(input)).toBe(url)
      expect(parseDramaCardReference(input)).toEqual({ projectId: 'p', name, assetId })
    }
  })
  it.each(['oxlyc-local://asset/p/.oxlyc/drama-media/123.png', 'oxlyc-local://asset/p/drama-scene-image.png',
    'oxlyc-local://asset/p/drama-character-portrait.bin', 'oxlyc-local://asset/p/assets/drama-scene-City',
    'https://example.test/p/drama-scene-City', 'oxlyc-local://asset/p/drama-prop-%XX'])('leaves media and unrelated paths alone', input => {
    expect(parseDramaCardReference(input)).toBeUndefined()
  })
})
