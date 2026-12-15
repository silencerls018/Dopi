import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { indexMedia, organizeMedia, resolveMediaPath } from './managedMedia'

let root: string, original: string
const key = '.oxlyc/media/clip.mp4'
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-node-rename-'))
  original = path.join(root, '成果/视频/原片.mp4')
  fs.mkdirSync(path.dirname(original), { recursive: true })
  fs.writeFileSync(original, 'video bytes')
  fs.writeFileSync(original + '.meta', JSON.stringify({ kind: 'generated', mediaKey: key }))
  indexMedia(root, key, original)
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, { force: true, recursive: true })
})

it('renames shared media without copying bytes or requiring hard links, and retains collision suffixes', () => {
  const link = vi.spyOn(fs, 'linkSync')
  const copy = vi.spyOn(fs, 'copyFileSync')
  const occupied = path.join(path.dirname(original), '开场.mp4')
  fs.writeFileSync(occupied, 'other clip')
  expect(organizeMedia(root, key, '开场', undefined)?.title).toBe('开场(1)')
  expect(organizeMedia(root, key, '新版', undefined)?.title).toBe('新版')
  expect(fs.readFileSync(resolveMediaPath(root, key), 'utf8')).toBe('video bytes')
  expect(fs.readFileSync(occupied, 'utf8')).toBe('other clip')
  expect(fs.existsSync(original)).toBe(false)
  expect(copy).not.toHaveBeenCalled()
  expect(link).not.toHaveBeenCalled()
})

it('preserves the original and releases reserved names if the filesystem refuses the move', () => {
  const destination = path.join(path.dirname(original), '改名.mp4')
  const rename = fs.renameSync
  const fault = vi.spyOn(fs, 'renameSync').mockImplementation((source, next) => {
    if (source === original) throw new Error('file is busy')
    return rename(source, next)
  })
  expect(() => organizeMedia(root, key, '改名', undefined)).toThrow('file is busy')
  expect(resolveMediaPath(root, key)).toBe(original)
  expect(fs.existsSync(destination)).toBe(false)
  expect(fs.existsSync(destination + '.meta')).toBe(false)
  fault.mockRestore()
  expect(organizeMedia(root, key, '改名', undefined)?.title).toBe('改名')
  expect(resolveMediaPath(root, key)).toBe(destination)
})
