import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-scene-folder-'))
vi.mock('../projects/repository', () => ({
  projectDirById: () => root,
  sanitizeName: (value: unknown, fallback: string) => String(value || fallback).replace(/[\\/:*?"<>|]/g, '_'),
}))

import { deleteSceneFolder, ensureSceneFolder, renameSceneFolder } from './sceneFolder'

afterEach(() => {
  for (const entry of fs.readdirSync(root)) fs.rmSync(path.join(root, entry), { recursive: true, force: true })
})

describe('sceneFolder', () => {
  it('为场次建立 images/videos 分类目录', () => {
    const info = ensureSceneFolder('p1', '1-1')
    expect(info.relativePath).toBe('1-1')
    expect(fs.existsSync(path.join(root, '1-1', 'images'))).toBe(true)
    expect(fs.existsSync(path.join(root, '1-1', 'videos'))).toBe(true)
  })

  it('改名与删除只作用于目标场次目录', () => {
    ensureSceneFolder('p1', '1-1')
    renameSceneFolder('p1', '1-1', '第一场')
    expect(fs.existsSync(path.join(root, '第一场', 'images'))).toBe(true)
    deleteSceneFolder('p1', '第一场')
    expect(fs.existsSync(path.join(root, '第一场'))).toBe(false)
  })

  it('不会让场次名覆盖项目保留目录', () => {
    const info = ensureSceneFolder('p1', 'assets')
    expect(info.name).toBe('assets-scene')
    expect(info.absolutePath).toBe(path.join(root, 'assets-scene'))
  })
})
