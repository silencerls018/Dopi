import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js'
import { strToU8, unzipSync, zipSync } from 'fflate'
import { extractProjectArchive, writeProjectArchive } from './projectArchive'

describe('portable project ZIP', () => {
  let temp: string, project: string, archive: string, stage: string
  const manifest = '{"id":"acceptance","name":"测试项目"}'
  beforeEach(async () => {
    temp = await fs.mkdtemp(path.join(os.tmpdir(), 'dopi-project-archive-'))
    project = path.join(temp, '拍摄项目')
    await fs.mkdir(path.join(project, '.oxlyc'), { recursive: true })
    await fs.writeFile(path.join(project, '.oxlyc', 'project.json'), manifest)
    archive = path.join(temp, '项目.zip')
    stage = path.join(temp, 'import')
    await fs.mkdir(stage)
  })
  afterEach(async () => { await fs.rm(temp, { recursive: true, force: true }) })

  it('writes only the requested media and generated manifest, preserving binary files', async () => {
    const picture = Buffer.from([0, 0xff, 0xc2, 0x80])
    await fs.mkdir(path.join(project, '素材', '空目录'), { recursive: true })
    await fs.writeFile(path.join(project, '素材', '图.png'), picture)
    await fs.writeFile(path.join(project, '.notes'), '备注')
    await fs.writeFile(path.join(project, '素材', '分镜.txt'), '')
    const { size, mtimeMs } = await fs.stat(path.join(project, '素材', '图.png'))
    await writeProjectArchive(project, archive, [
      { relative: '.oxlyc/project.json', json: JSON.parse(manifest) },
      { relative: '素材/图.png', size, mtimeMs },
    ])
    const contents = unzipSync(await fs.readFile(archive))
    expect(Object.keys(contents).sort()).toEqual(['.oxlyc/project.json', '素材/图.png'])
    expect(Buffer.from(contents['素材/图.png'])).toEqual(picture)
    const root = await extractProjectArchive(archive, stage)
    expect(root).toBe(stage)
    expect(await fs.readFile(path.join(root, '.oxlyc', 'project.json'), 'utf8')).toBe(manifest)
    expect(await fs.readFile(path.join(root, '素材', '图.png'))).toEqual(picture)
    expect(await fs.readdir(path.join(root, '素材'))).toEqual(['图.png'])
  })

  it('opens manually zipped project folders with one wrapper and a workspace manifest', async () => {
    await fs.writeFile(archive, zipSync({ '拍摄项目/.oxlyc/project.json': strToU8(manifest) }))
    expect(await extractProjectArchive(archive, stage)).toBe(path.join(stage, '拍摄项目'))
  })

  it('recognizes ZIP64 archives used for large projects', async () => {
    const writer = new ZipWriter(new Uint8ArrayWriter(), { zip64: true, useWebWorkers: false })
    await writer.add('.oxlyc/project.json', new TextReader(manifest))
    await fs.writeFile(archive, await writer.close())
    expect(await extractProjectArchive(archive, stage)).toBe(stage)
    expect(await fs.readFile(path.join(stage, '.oxlyc', 'project.json'), 'utf8')).toBe(manifest)
  })

  it('reports a damaged asset instead of importing a partial project', async () => {
    const data = Buffer.from(zipSync({ '.oxlyc/project.json': strToU8(manifest), 'asset.bin': strToU8('test asset content') }, { level: 0 }))
    data[data.indexOf('test asset content')] ^= 1
    await fs.writeFile(archive, data)
    await expect(extractProjectArchive(archive, stage)).rejects.toThrow()
  })

  it('rejects a ZIP containing multiple projects or names that collide on another OS', async () => {
    for (const names of [['one/.oxlyc/project.json', 'two/.oxlyc/project.json'], ['.oxlyc/project.json', 'Photo/image.png', 'photo/second.png']]) {
      await fs.writeFile(archive, zipSync(Object.fromEntries(names.map(name => [name, strToU8(manifest)]))))
      await expect(extractProjectArchive(archive, stage)).rejects.toThrow()
      expect(await fs.readdir(stage)).toEqual([])
    }
  })

  it('rejects a destination inside the source and preserves existing archives on export failure', async () => {
    await expect(writeProjectArchive(project, path.join(project, 'copy.zip'), [])).rejects.toThrow(/之外/)
    await fs.writeFile(archive, 'original')
    await fs.symlink(temp, path.join(project, 'external'), 'junction')
    await expect(writeProjectArchive(project, archive, [{ relative: 'external/file.png', size: 1, mtimeMs: 1 }])).rejects.toThrow(/链接/)
    expect(await fs.readFile(archive, 'utf8')).toBe('original')
    expect((await fs.readdir(temp)).sort()).toEqual(['拍摄项目', '项目.zip', 'import'].sort())
  })
})
