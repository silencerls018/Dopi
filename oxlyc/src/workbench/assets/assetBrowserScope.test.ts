import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { browserProjectAssets } from './useAssetBrowserPool'
import { canvasNodeToAssetRefs } from './assetTypes'
import { createDefaultGenerationCanvasSnapshot } from '../generationCanvas/store/generationCanvasDefaults'
import { createGenerationNode } from '../generationCanvas/model/graphOps'

describe('asset browser scope and dismissal', () => {
  it('combines live active canvas, other snapshots and project files without stale active results', () => {
    const node = (id: string, url: string) => ({ ...createGenerationNode({ id, kind: 'image' }),
      result: { id: `result-${id}`, type: 'image' as const, url, createdAt: 1 },
    })
    const current = canvasNodeToAssetRefs(node('live', 'live.png'))
    const old = canvasNodeToAssetRefs(node('other', 'other.png'))[0]
    const entries = [
      { id: 'a', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: { ...createDefaultGenerationCanvasSnapshot(), nodes: [node('stale', 'stale.png')] } },
      { id: 'b', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: { ...createDefaultGenerationCanvasSnapshot(), nodes: [node('other', 'other.png')] } },
    ]
    const result = browserProjectAssets(current, [{ ...old, id: 'file-other' }, { ...old, id: 'external', renderUrl: 'external.png' }], entries, 'a')
    expect(result.map((asset) => asset.renderUrl).sort()).toEqual(['external.png', 'live.png', 'other.png'])
    expect(result.find((asset) => asset.renderUrl === 'other.png')?.otherCanvas).toBe(true)
    expect(current.map((asset) => asset.renderUrl)).toEqual(['live.png'])
  })

  it('keeps background clicks and context menus from dismissing the shared dialog', () => {
    const source = readFileSync(new URL('./AssetBrowserDialog.tsx', import.meta.url), 'utf8')
    expect(source).not.toContain('event.target === event.currentTarget) onClose()')
    expect(source).toContain('setHost(portalHost || document.body)')
    expect(source).toContain('onContextMenu=')
    expect(source).toContain('event.stopImmediatePropagation()')
    expect(source).toContain('data-canvas-pointer-lock="true"')
  })
})
