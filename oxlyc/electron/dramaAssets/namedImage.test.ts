import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { saveDramaImage } from './libraryStore'
import { prepareNamedDramaImage } from './namedImage'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
const folder = '全剧资产原图'
let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-named-image-')) })
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }) })

it('returns a named independent copy with its true extension and reuses it across concurrent requests', async () => {
  const { mediaKey } = saveDramaImage(root, 'A', 'upload.dat', png)
  const prepare = () => prepareNamedDramaImage(root, mediaKey, '林岚01 · 雨衣.JPG')
  const relative = folder + '/林岚01 · 雨衣.png'
  expect(await Promise.all([prepare(), prepare(), prepare()])).toEqual([relative, relative, relative])
  expect(await prepare()).toBe(relative)
  expect(fs.readdirSync(path.join(root, folder))).toEqual(['林岚01 · 雨衣.png'])
  expect(fs.readFileSync(path.join(root, relative))).toEqual(png)
  fs.writeFileSync(path.join(root, relative), 'user edit')
  const next = await prepare()
  expect(next).not.toBe(relative)
  expect(await prepare()).toBe(next)
  expect(fs.readFileSync(path.join(root, relative), 'utf8')).toBe('user edit')
  expect(fs.readFileSync(path.join(root, mediaKey))).toEqual(png)
})

it('preserves existing directories and user-edited collisions while retaining distinct same-named versions', async () => {
  const original = saveDramaImage(root, 'A', 'a', png)
  const other = saveDramaImage(root, 'A', 'b', Buffer.concat([png, Buffer.from('other')]))
  fs.mkdirSync(path.join(root, folder, '定稿.png'), { recursive: true })
  const [first, second] = await Promise.all([original, other].map(image => prepareNamedDramaImage(root, image.mediaKey, '定稿')))
  expect(first).not.toBe(second)
  expect(fs.statSync(path.join(root, folder, '定稿.png')).isDirectory()).toBe(true)
  fs.writeFileSync(path.join(root, second), 'manual')
  const third = await prepareNamedDramaImage(root, other.mediaKey, '定稿')
  expect(third).not.toBe(second)
  expect(await prepareNamedDramaImage(root, other.mediaKey, '定稿')).toBe(third)
  expect(fs.readFileSync(path.join(root, second), 'utf8')).toBe('manual')
  expect(fs.readFileSync(path.join(root, third))).toEqual(fs.readFileSync(path.join(root, other.mediaKey)))
})

it('sanitizes Windows device names, separators, trailing dots and long Unicode labels', async () => {
  const { mediaKey } = saveDramaImage(root, 'A', 'a', png)
  expect(await prepareNamedDramaImage(root, mediaKey, 'CON... ')).toBe(folder + '/_CON.png')
  expect(await prepareNamedDramaImage(root, mediaKey, '女主/雨衣:夜戏?')).toBe(folder + '/女主 雨衣 夜戏.png')
  const long = await prepareNamedDramaImage(root, mediaKey, '🎬'.repeat(150))
  expect(Buffer.byteLength(path.basename(long))).toBeLessThanOrEqual(255)
})

it('refuses non-library paths and tampered content without creating user-facing files', async () => {
  const { mediaKey } = saveDramaImage(root, 'A', 'a', png)
  for (const key of [mediaKey.replace('drama-media', '..'), mediaKey + '?v=1', mediaKey.replace('.png', '.svg'), mediaKey.toUpperCase()]) {
    await expect(prepareNamedDramaImage(root, key, 'a')).rejects.toThrow()
  }
  fs.appendFileSync(path.join(root, mediaKey), 'changed')
  await expect(prepareNamedDramaImage(root, mediaKey, 'a')).rejects.toThrow('已变更')
  expect(fs.existsSync(path.join(root, folder))).toBe(false)
})

it('keeps exports inside the project and preserves a conflicting file at the folder path', async () => {
  const { mediaKey } = saveDramaImage(root, 'A', 'a', png)
  const dest = path.join(root, folder)
  fs.writeFileSync(dest, 'keep')
  await expect(prepareNamedDramaImage(root, mediaKey, 'a')).rejects.toThrow()
  expect(fs.readFileSync(dest, 'utf8')).toBe('keep')
  fs.unlinkSync(dest)
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-named-destination-'))
  try {
    fs.symlinkSync(elsewhere, dest, 'junction')
    await expect(prepareNamedDramaImage(root, mediaKey, 'a')).rejects.toThrow()
    expect(fs.readdirSync(elsewhere)).toEqual([])
  } finally { fs.rmSync(elsewhere, { recursive: true, force: true }) }
})
