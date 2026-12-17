import { expect, it } from 'vitest'
import { SCRIPT_FILE_EXTENSIONS } from './scriptFiles'
import { canvasAttachmentManifest, isCanvasPromptDocument, sanitizeCanvasAttachments, sanitizePersistedCanvasAttachments } from './canvasAttachments'

const attachment = { id: 'file-1', url: 'oxlyc-local://asset/project/assets/upload/schema.sql', fileName: 'schema.sql', contentType: 'application/sql', kind: 'file' }
it('recognizes static webpages and script files without an OS MIME, while leaving code out of prompt shortcuts', () => {
  for (const ext of ['HTML', ...SCRIPT_FILE_EXTENSIONS]) {
    expect(isCanvasPromptDocument({ kind: 'file', fileName: '台词.' + ext, contentType: 'application/octet-stream' })).toBe(true)
  }
  expect(isCanvasPromptDocument({ kind: 'file', fileName: '页面', contentType: 'application/xhtml+xml; charset=utf-8' })).toBe(true)
  expect(isCanvasPromptDocument({ kind: 'file', fileName: 'app.js', contentType: 'text/javascript' })).toBe(false)
  expect(isCanvasPromptDocument({ kind: 'image', fileName: 'image.html.png', contentType: 'image/png' })).toBe(false)
})

it('keeps durable attachment identity while excluding transient and executable caller fields', () => {
  const actual = sanitizeCanvasAttachments([{ ...attachment, previewUrl: 'blob:temporary', run: 'not executable', source: { projectId: 'project', canvasId: 'canvas', nodeId: 'node' } }])
  expect(actual).toEqual([{ ...attachment, source: { projectId: 'project', canvasId: 'canvas', nodeId: 'node' } }])
  const manifest = canvasAttachmentManifest(actual)
  expect(manifest).toContain('schema.sql')
  expect(manifest).toContain('file-1')
  expect(manifest).not.toContain(attachment.url)
  expect(manifest).not.toContain('blob:')
})
it('rejects duplicate IDs, external paths, invalid sizes and oversized files instead of silently dropping them', () => {
  for (const input of [[attachment, attachment], [{ ...attachment, url: 'file:///private' }], [{ ...attachment, sizeBytes: -1 }],
    [{ ...attachment, sizeBytes: 31 * 1024 * 1024 }], [{ ...attachment, kind: {} }], [{ ...attachment, source: {} }]]) {
    expect(() => sanitizeCanvasAttachments(input)).toThrow()
  }
  expect(sanitizeCanvasAttachments(undefined)).toEqual([])
  expect(sanitizeCanvasAttachments([{ ...attachment, fileName: 'clip.mp4', contentType: 'video/mp4', sizeBytes: 200 * 1024 * 1024 }])).toHaveLength(1)
})

it('recovers durable history per attachment without retaining previews, pending uploads or private fields', () => {
  const first = { ...attachment, status: 'ready', sizeBytes: 14, source: { projectId: 'project', canvasId: 'canvas', nodeId: 'node' } }
  const second = { ...attachment, id: 'older-file' }
  const stored = sanitizePersistedCanvasAttachments([
    { ...first, previewUrl: 'blob:private', error: 'upload-detail', localPath: 'C:/private.sql' },
    { ...first, fileName: 'duplicate.sql' }, null, { ...attachment, id: 'broken', source: {} },
    { ...attachment, id: 'blob', url: 'blob:private' }, { ...attachment, id: 'remote', url: 'https://example.test/private' },
    { ...attachment, id: 'local', url: 'file:///private' }, { ...attachment, id: 'uploading', status: 'uploading' },
    { ...attachment, id: 'failed', status: 'error' }, second,
  ])
  expect(stored).toEqual([first, { ...second, sizeBytes: 0, status: 'ready' }])
  expect(sanitizePersistedCanvasAttachments(stored)).toEqual(stored)
  expect(sanitizePersistedCanvasAttachments('broken')).toEqual([])
  expect(sanitizePersistedCanvasAttachments(Array.from({ length: 40 }, (_, i) => ({ ...attachment, id: `f${i}` })))).toHaveLength(32)
})
