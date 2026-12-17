import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { buildOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { registerAssetsIpc } from './assetsIpc'
import { identicalProjectImages } from './identicalProjectImages'
import { indexMedia } from './managedMedia'

const { handle } = vi.hoisted(() => ({ handle: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle }, dialog: {} }))
vi.mock('./downloadPrefs', () => ({}))
vi.mock('../projects/repository', () => ({ projectDirById: (id: string) => id === 'example' ? root : null }))

let temp: string, root: string
const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300000, 7)])
const url = (relative: string) => buildOxlycLocalAssetUrl('example', relative)
function save(relative: string, data = png) {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, data)
  return url(relative)
}

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-identical-'))
  root = path.join(temp, 'project')
  fs.mkdirSync(root)
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(temp, { force: true, recursive: true })
})

it('matches managed keys to independent copies, reading the complete image even when sizes and first blocks coincide', async () => {
  const key = '.oxlyc/media/a.png'
  const file = path.join(root, '素材/场景.png')
  save('素材/场景.png')
  fs.writeFileSync(file + '.meta', JSON.stringify({ mediaKey: key }))
  indexMedia(root, key, file)
  const copy = save('.oxlyc/drama-media/b.png')
  const different = Buffer.from(png)
  different[different.length - 1]++
  const other = save('c.png', different)
  const otherCopy = save('d.png', different)
  const single = save('unique.png', png.subarray(0, 200))
  const open = vi.spyOn(fsp, 'open')
  const groups = await identicalProjectImages('example', [url(key), copy, copy, other, otherCopy, single])
  expect(groups).toEqual([[url(key), copy], [other, otherCopy]])
  expect(open).toHaveBeenCalledTimes(4)
  expect(fs.readFileSync(file).equals(png)).toBe(true)
})

it('drops stale managed keys when the pointed-to file changes during comparison', async () => {
  const key = '.oxlyc/media/a.png'
  const original = path.join(root, 'original.png')
  const replacement = path.join(root, 'replacement.png')
  save('original.png')
  save('replacement.png', png.subarray(0, 200))
  for (const file of [original, replacement]) fs.writeFileSync(file + '.meta', JSON.stringify({ mediaKey: key }))
  indexMedia(root, key, original)
  const copy = save('copy.png')
  const open = fsp.open
  vi.spyOn(fsp, 'open').mockImplementationOnce((...args) => {
    indexMedia(root, key, replacement)
    return open(...args)
  })
  expect(await identicalProjectImages('example', [url(key), copy])).toEqual([])
})

it('ignores cross-project, external, disguised, missing, traversal and symlink targets', async () => {
  const a = save('a.png')
  const b = save('b.png')
  fs.writeFileSync(path.join(temp, 'outside.png'), png)
  fs.symlinkSync(temp, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir')
  const candidates = [
    a, b, 'https://example.test/a.png', 'file:///a.png', 'oxlyc-local://asset/other/a.png',
    'oxlyc-local://asset/example/%2E%2E/outside.png', url('linked/outside.png'), url('missing.png'),
    save('text.txt'), save('fake.png', Buffer.alloc(100)), save('fake2.png', Buffer.alloc(100)),
  ]
  expect(await identicalProjectImages('example', candidates)).toEqual([[a, b]])
  expect(await identicalProjectImages('example', [a, a])).toEqual([])
  expect(await identicalProjectImages('unknown', [a, b])).toEqual([])
})

it('skips oversized batches and same-size groups beyond the byte budget without opening them', async () => {
  const urls = Array.from({ length: 5 }, (_, i) => save(i + '.png'))
  const open = vi.spyOn(fsp, 'open')
  const oversized = fs.statSync(path.join(root, '0.png'))
  const stat = vi.spyOn(fsp, 'lstat').mockResolvedValue(oversized)
  expect(await identicalProjectImages('example', [...urls, ...Array(256).fill(urls[0])])).toEqual([])
  expect(stat).not.toHaveBeenCalled()
  oversized.size = 60 * 1024 * 1024
  expect(await identicalProjectImages('example', urls)).toEqual([])
  oversized.size = 65 * 1024 * 1024
  expect(await identicalProjectImages('example', urls.slice(0, 2))).toEqual([])
  expect(open).not.toHaveBeenCalled()
})

it('queues concurrent batches and shares duplicate in-flight comparisons', async () => {
  const groups = Array.from({ length: 4 }, (_, i) => [save(i + 'a.png'), save(i + 'b.png')])
  const open = vi.spyOn(fsp, 'open')
  const batches = [...groups, groups[0], groups[3]]
  const result = await Promise.all(batches.map(batch => identicalProjectImages('example', batch)))
  expect(result).toEqual(batches.map(batch => [batch]))
  expect(open).toHaveBeenCalledTimes(8)
})

it('accepts IPC only from the main frame of the owning project', async () => {
  registerAssetsIpc()
  const compare = handle.mock.calls.find(([channel]) => channel === 'oxlyc:assets:identical-project-images')![1]
  const urls = [save('a.png'), save('b.png')]
  const sender = { mainFrame: {}, getURL: () => 'file:///index.html#/studio?projectId=example' }
  expect(await compare({ sender, senderFrame: {} }, 'example', urls)).toEqual([])
  expect(await compare({ sender, senderFrame: sender.mainFrame }, 'example', urls)).toEqual([urls])
  sender.getURL = () => 'file:///index.html?projectId=other'
  expect(await compare({ sender, senderFrame: sender.mainFrame }, 'example', urls)).toEqual([])
})
