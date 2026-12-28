import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { legacyFileView, legacyModelDownloadName } from './legacyFileView'
import { resolveNodeRenderKind } from './resolveRenderKind'

const saved: GenerationCanvasNode = {
  id: 'file',
  kind: 'panorama',
  title: 'Original',
  position: { x: 50, y: 60 },
  categoryId: 'scene',
  renderKind: 'scene-card',
  status: 'error',
}

describe('displaying media from older projects', () => {
  it('uses a stored image URL as a normal image without editing its source', () => {
    const node = { ...saved, meta: { imageUrl: 'image.jpg' } }
    const view = legacyFileView(node)
    expect(view.result).toMatchObject({ type: 'image', url: 'image.jpg' })
    expect(resolveNodeRenderKind(view)).toBeUndefined()
    expect(node.result).toBeUndefined()
    expect(node.status).toBe('error')
  })

  it('keeps a model available as a file even after a failed re-run or failed localization', () => {
    const file = { id: 'a', createdAt: 12, type: 'model3d' as const, url: 'oxlyc-local://asset/p/old.glb' }
    const view = legacyFileView({ ...saved, kind: 'model3d', history: [file] })
    expect(view.result).toEqual(file)
    expect(view.status).toBe('success')
    expect(resolveNodeRenderKind(view)).toBeUndefined()
    const remote = { ...file, url: undefined, providerUrl: 'https://example.org/file.glb' }
    expect(legacyFileView({ ...view, result: remote }).result?.url).toBe(remote.providerUrl)
    expect(remote.url).toBeUndefined()
  })

  it('leaves an empty record without a fake result or a stale generation spinner', () => {
    expect(legacyFileView({ ...saved, status: 'running' })).toMatchObject({ status: 'idle', result: undefined })
  })

  it('retains the file format for downloads with or without a URL extension', () => {
    expect(legacyModelDownloadName('/a.gltf?key=1', undefined, 'Part')).toBe('Part.gltf')
    expect(legacyModelDownloadName('/a?key=1', 'old.glb', 'Title')).toBe('old.glb')
    expect(legacyModelDownloadName('/a?key=1', undefined, 'Title')).toBe('Title.glb')
  })
})
