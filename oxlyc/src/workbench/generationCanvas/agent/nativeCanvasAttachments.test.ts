import { describe, expect, it } from 'vitest'
import { nativeCanvasAttachmentLimit, readyCanvasAttachments } from './nativeCanvasAttachments'
import type { ComposerAttachment } from '../../ai/composer/composerAttachmentTypes'

const attachment: ComposerAttachment = { id: 'file', fileName: '对白.sql', contentType: 'text/plain', kind: 'file', sizeBytes: 12, status: 'ready',
  url: 'oxlyc-local://asset/project/upload.sql', source: { projectId: 'project', canvasId: 'canvas', nodeId: 'node' } }
describe('native canvas attachment snapshots', () => {
  it('only submits ready files in this exact scope and never transient browser preview URLs', () => {
    const rows = [attachment, { ...attachment, id: 'upload', status: 'uploading' as const, previewUrl: 'blob:temporary' },
      { ...attachment, id: 'failed', status: 'error' as const }, { ...attachment, id: 'other', source: { ...attachment.source!, canvasId: 'other' } }]
    expect(readyCanvasAttachments(rows, 'project', 'canvas')).toEqual([{ ...attachment, status: undefined }].map(({ status: _status, ...item }) => item))
    expect(readyCanvasAttachments([attachment], 'other-project', 'canvas')).toEqual([])
    const snapshot = readyCanvasAttachments([attachment], 'project', 'canvas')
    snapshot[0].source!.nodeId = 'changed'
    expect(attachment.source!.nodeId).toBe('node')
  })
  it('raises only video capacity, preserving the general file limit', () => {
    for (const file of [{ name: 'clip.mp4', type: '' }, { name: 'clip', type: 'video/mp4' }]) expect(nativeCanvasAttachmentLimit(file)).toBe(256 * 1024 * 1024)
    for (const name of ['recording.wav', 'photo.png', 'data.sql', 'notes.md']) expect(nativeCanvasAttachmentLimit({ name, type: '' })).toBe(30 * 1024 * 1024)
  })
})
