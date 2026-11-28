import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const { createMusicStorage } = createRequire(import.meta.url)('../resources/music-workbench/music-storage.js')

describe('music save location', () => {
  it('keeps existing files, persists the new root across restarts and routes all new music folders', () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'music-storage-'))
    try {
      const original = path.join(temporary, 'original')
      fs.mkdirSync(path.join(original, 'searched-music'), { recursive: true })
      const oldFile = path.join(original, 'searched-music', 'old.mp3')
      fs.writeFileSync(oldFile, 'existing audio')
      const musicRoot = path.join(temporary, '系统音乐')
      const storage = createMusicStorage(original, { musicRoot })
      expect(storage.view()).toEqual({ root: musicRoot, isDefault: true, mode: 'system' })
      const chosen = path.join(temporary, '新音乐目录')
      storage.save(chosen)
      const restarted = createMusicStorage(original, { musicRoot })
      expect(restarted.view()).toEqual({ root: chosen, isDefault: false, mode: 'custom' })
      expect(restarted.directory('searched-music')).toBe(path.join(original, 'searched-music'))
      expect(restarted.directory('adopted-music')).toBe(path.join(original, 'adopted-music'))
      expect(restarted.directory('favorites')).toBe(path.join(chosen, '收藏音乐'))
      expect(restarted.directory('generated-music')).toBe(path.join(chosen, 'AI生成'))
      expect(restarted.favoriteDirectory(restarted.view(), { id: 'default', name: '默认收藏' })).toBe(path.join(chosen, '收藏音乐'))
      expect(restarted.favoriteDirectory(restarted.view(), { id: 'a', name: '战争' })).toBe(path.join(chosen, '收藏音乐', '战争'))
      const unsafe = restarted.favoriteDirectory(restarted.view(), { id: 'b', name: '../escape' })
      expect(path.dirname(unsafe)).toBe(path.join(chosen, '收藏音乐'))
      expect(fs.readFileSync(oldFile, 'utf8')).toBe('existing audio')
      const invalid = path.join(temporary, 'not-a-folder')
      fs.writeFileSync(invalid, 'file')
      expect(() => storage.save(invalid)).toThrow()
      expect(storage.view().root).toBe(chosen)
      expect(() => storage.save('relative/folder')).toThrow()
    } finally { fs.rmSync(temporary, { recursive: true, force: true }) }
  })
  it('uses the system folder independently of projects, captures settings per task, and restores the default', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-project-storage-'))
    try {
      const musicRoot = path.join(root, 'redirected-system-music')
      const storage = createMusicStorage(root, { musicRoot })
      const first = await storage.capture()
      storage.save(path.join(root, 'custom'))
      expect((await storage.capture()).mode).toBe('custom')
      expect(storage.directory('favorites', first)).toBe(path.join(musicRoot, '收藏音乐'))
      expect(await storage.reset()).toMatchObject({ mode: 'system', root: musicRoot })
      expect(() => createMusicStorage(root, { musicRoot: 'relative' })).toThrow()
      expect(() => storage.directory('../escape')).toThrow()
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})
