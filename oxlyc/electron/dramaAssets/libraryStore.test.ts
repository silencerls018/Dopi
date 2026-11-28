import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readDramaDocument, saveDramaImage, writeDramaDocument } from './libraryStore'
import { readDramaReferenceImage } from './draftReference'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')

describe('project drama library', () => {
  let root: string
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-library-')) })
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

  it('reads only the original image bytes of an explicitly attached project reference', async () => {
    const image = saveDramaImage(root, 'A', '写词参考图', png)
    const ref = { id: 'ref', kind: 'image' as const, fileName: '参考.png', contentType: 'image/png', url: image.url }
    const controller = new AbortController()
    const read = (url = ref.url) => readDramaReferenceImage(root, 'A', { ...ref, url }, controller.signal)
    expect(await read()).toEqual(png)
    await expect(read(ref.url.replace('asset/A/', 'asset/B/'))).rejects.toThrow('本项目')
    await expect(read('oxlyc-local://asset/A/.oxlyc/project.json')).rejects.toThrow('参考图')
    fs.appendFileSync(path.join(root, image.mediaKey), 'changed')
    await expect(read()).rejects.toThrow('已变更')
    controller.abort()
    await expect(read()).rejects.toThrow()
  })

  it('opens existing projects without writing and rejects a stale window save', () => {
    expect(readDramaDocument(root, 'A')).toEqual({ revision: 0, document: null })
    expect(fs.readdirSync(root)).toEqual([])
    const document = { version: 1, library: { assets: ['林夏'] }, layout: {}, generation: {} }
    expect(writeDramaDocument(root, 'A', 0, document)).toEqual({ ok: true, revision: 1 })
    expect(writeDramaDocument(root, 'A', 0, {})).toEqual({ ok: false, revision: 1 })
    expect(readDramaDocument(root, 'A')).toEqual({ revision: 1, document })
    expect(() => readDramaDocument(root, 'B')).toThrow()
    expect(fs.existsSync(path.join(root, '.oxlyc', 'project.json'))).toBe(false)
  })

  it('recovers a valid backup and preserves the damaged version for inspection', () => {
    writeDramaDocument(root, 'A', 0, { title: '第一版' })
    writeDramaDocument(root, 'A', 1, { title: '第二版' })
    fs.writeFileSync(path.join(root, '.oxlyc/drama-assets.json'), 'broken')
    expect(readDramaDocument(root, 'A')).toEqual({ revision: 1, document: { title: '第一版' } })
    expect(fs.readdirSync(path.join(root, '.oxlyc')).filter(name => name.includes('.corrupt-'))).toHaveLength(1)
    expect(writeDramaDocument(root, 'A', 1, { title: '恢复' })).toEqual({ ok: true, revision: 2 })
  })

  it('deduplicates real image bytes and returns a project URL with no filename dependency', () => {
    const original = saveDramaImage(root, '项目 A', '造型.jpg', png)
    const renamed = saveDramaImage(root, '项目 A', '改名.png', png)
    expect(renamed.url).toBe(original.url)
    expect(renamed.url).toContain(encodeURIComponent('项目 A'))
    expect(renamed.name).toBe('改名.png')
    expect(original.mediaKey).toMatch(/\.png$/)
    expect(fs.readFileSync(path.join(root, original.mediaKey))).toEqual(png)
    expect(fs.readdirSync(path.join(root, '.oxlyc/drama-media'))).toHaveLength(1)
    expect(() => saveDramaImage(root, '项目 A', 'fake.png', Buffer.from('<html/>'))).toThrow()
  })
})
