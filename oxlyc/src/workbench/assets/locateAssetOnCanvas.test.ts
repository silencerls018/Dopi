import { describe, expect, it } from 'vitest'
import { findAssetCanvasLocation, findAssetCanvasNodeId } from './locateAssetOnCanvas'
import type { AssetRef } from './assetTypes'
import type { ProjectGenerationCanvasEntry } from '../project/projectRecordSchema'

const current: AssetRef = {
  id: 'current:result', kind: 'image', name: 'Image', renderUrl: 'local://current.png',
  ownerNodeId: 'current', source: 'canvas', origin: { source: 'canvas', nodeId: 'current' },
}

describe('locate asset in live canvas', () => {
  it('locates current results and project files with the same media URL', () => {
    expect(findAssetCanvasNodeId(current, [current])).toBe('current')
    expect(findAssetCanvasNodeId({ ...current, source: 'project', origin: {
      source: 'project', projectId: 'project', relativePath: 'image.png',
    } }, [current])).toBe('current')
  })
  it('does not mistake reused node ids on another canvas for the same media', () => {
    expect(findAssetCanvasNodeId({ ...current, otherCanvas: true, renderUrl: 'local://other.png' }, [current])).toBeNull()
    expect(findAssetCanvasNodeId(current, [])).toBeNull()
  })
  it('finds media copied to the current canvas, including historical results', () => {
    expect(findAssetCanvasNodeId({ ...current, otherCanvas: true }, [{ ...current,
      ownerNodeId: 'copy', origin: { source: 'canvas', nodeId: 'copy', resultId: 'historical-result' },
    }])).toBe('copy')
  })
  it('prefers the original live node when the same media appears more than once', () => {
    expect(findAssetCanvasNodeId(current, [{ ...current, ownerNodeId: 'copy',
      origin: { source: 'canvas', nodeId: 'copy' },
    }, current])).toBe('current')
  })

  const canvases: ProjectGenerationCanvasEntry[] = ['1-1', '1-2'].map((name) => ({
    id: name, name, createdAt: 1, updatedAt: 1,
    snapshot: { nodes: [{ id: 'reused', kind: 'asset', position: { x: 0, y: 0 },
      result: { id: 'result', type: 'image', url: `local://${name}.png`, createdAt: 1 },
    }], edges: [], groups: [], selectedNodeIds: [] },
  }))
  it('returns the destination canvas name and node even when node ids are reused', () => {
    expect(findAssetCanvasLocation({ ...current, otherCanvas: true, renderUrl: 'local://1-2.png' }, [current], canvases, '1-1'))
      .toEqual({ canvasId: '1-2', canvasName: '1-2', nodeId: 'reused' })
  })
  it('never locates a removed result from the stale active snapshot', () => {
    expect(findAssetCanvasLocation({ ...current, renderUrl: 'local://1-1.png' }, [], canvases, '1-1')).toBeNull()
  })
  it('finds the matching category on a different canvas ahead of a live same-name storyboard copy', () => {
    const original = { ...canvases[1].snapshot.nodes[0], categoryId: 'cast', title: current.name }
    const other = { ...canvases[1], snapshot: { ...canvases[1].snapshot, nodes: [original] } }
    const entries = [canvases[0], other]
    const copies = new Map([[original.result!.url!, current.renderUrl]])
    expect(findAssetCanvasLocation(current, [current], entries, '1-1', copies))
      .toEqual({ canvasId: '1-2', canvasName: '1-2', nodeId: 'reused' })
    expect(findAssetCanvasLocation(current, [current], entries, '1-1')?.nodeId).toBe('current')
  })
  it('uses live current media before searching other canvases', () => {
    expect(findAssetCanvasLocation(current, [current], canvases, '1-1'))
      .toEqual({ canvasId: '1-1', canvasName: '1-1', nodeId: 'current' })
  })
  it('locates a history result on another canvas', () => {
    const historyCanvas: ProjectGenerationCanvasEntry = { ...canvases[1], snapshot: { ...canvases[1].snapshot,
      nodes: [{ ...canvases[1].snapshot.nodes[0], history: [{ id: 'old', type: 'image', url: current.renderUrl, createdAt: 1 }] }],
    } }
    expect(findAssetCanvasLocation(current, [], [canvases[0], historyCanvas], '1-1'))
      .toEqual({ canvasId: '1-2', canvasName: '1-2', nodeId: 'reused' })
  })
})
