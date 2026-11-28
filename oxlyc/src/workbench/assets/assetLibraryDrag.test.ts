import { describe, expect, it } from 'vitest'
import {
  parseAssetLibraryDragItems,
  serializeAssetLibraryDrag,
  type AssetLibraryDragPayload,
} from './assetLibraryDrag'

describe('assetLibraryDrag', () => {
  it('round-trips multiple selected assets and the pointer anchor', () => {
    const payloads: AssetLibraryDragPayload[] = [
      {
        kind: 'image',
        name: 'a.png',
        renderUrl: 'oxlyc-local://project/assets/a.png',
        origin: { source: 'project', projectId: 'project-1', relativePath: 'assets/a.png' },
        dragAnchor: { xRatio: 0.25, yRatio: 0.75 },
      },
      {
        kind: 'audio',
        name: 'voice.wav',
        renderUrl: 'oxlyc-local://project/assets/voice.wav',
        origin: { source: 'project', projectId: 'project-1', relativePath: 'assets/voice.wav' },
        audioTag: 'voice',
      },
    ]

    expect(parseAssetLibraryDragItems(serializeAssetLibraryDrag(payloads))).toEqual(payloads)
  })
})
