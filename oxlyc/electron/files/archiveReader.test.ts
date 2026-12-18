import { expect, it } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import { zipSync } from 'fflate'
import { gzipSync } from 'node:zlib'
import { isArchiveFile, readArchiveFiles } from './archiveReader'

it.each(['skill.tar', 'skill.tar.bz2', 'skill.tar.gz', 'skill.tar.xz', 'skill.7z', 'v4.rar', 'v5.rar'])('reads actual %s archive bytes without any installed archiver', async name => {
  const bytes = await fs.readFile(path.join(__dirname, 'fixtures/archives', name))
  expect(isArchiveFile(name, bytes)).toBe(true)
  const files = await readArchiveFiles(bytes)
  expect(files.length).toBeGreaterThan(0)
  expect(files.some(file => file.bytes.byteLength > 0)).toBe(true)
  expect(files.map(file => file.relativePath)).toContain(name.endsWith('.rar') ? 'example/README.md' : 'SKILL.md')
})
it.each(['a.tar', 'a.tar.bz2', 'a.tar.gz', 'a.tar.xz', 'lzma2.7z', 'bzip2.7z'])('rejects the links intentionally included in upstream %s', async name => {
  await expect(readArchiveFiles(await fs.readFile(path.join(__dirname, 'fixtures/archives', name)))).rejects.toThrow('链接')
})
it.each(['deflate-encrypted.zip', 'v4-encrypted.rar'])('reports encryption instead of UTF-8 for %s', async name => {
  await expect(readArchiveFiles(await fs.readFile(path.join(__dirname, 'fixtures/archives', name)))).rejects.toThrow('加密')
})
it('recognizes archive bytes with an arbitrary filename but leaves OOXML to the document reader', () => {
  const bytes = zipSync({ 'SKILL.md': Buffer.from('# Test') })
  expect(isArchiveFile('upload.bin', bytes)).toBe(true)
  expect(isArchiveFile('story.docx', bytes)).toBe(false)
})
it('reads single-file GZIP without treating the compressed bytes as UTF-8', async () => {
  const files = await readArchiveFiles(gzipSync(Buffer.from('# Skill\n中文正文')), undefined, 'SKILL.md.gz')
  expect(files[0].relativePath).toBe('SKILL.md')
  expect(Buffer.from(files[0].bytes).toString('utf8')).toBe('# Skill\n中文正文')
})
it('preserves distinct UTF-8 paths even when the decoder masks both names identically', async () => {
  const files = await readArchiveFiles(zipSync({
    '参考/镜头.md': Buffer.from('one'), '参考/布光.md': Buffer.from('two'),
  }))
  expect(files.map(file => [file.relativePath, Buffer.from(file.bytes).toString()])).toEqual([['参考/镜头.md', 'one'], ['参考/布光.md', 'two']])
  await expect(readArchiveFiles(zipSync({ '参考/*.md': Buffer.from('bad') }))).rejects.toThrow('不安全')
  await expect(readArchiveFiles(zipSync({ '../越界.md': Buffer.from('bad') }))).rejects.toThrow('不安全')
})
it('rejects unsafe paths, links and decompression bombs before installation', async () => {
  await expect(readArchiveFiles(zipSync({ '../outside': Buffer.from('no') }))).rejects.toThrow('不安全')
  await expect(readArchiveFiles(zipSync({ link: [Buffer.from('/outside'), { os: 3, attrs: 0o120777 << 16 }] }))).rejects.toThrow('链接')
  await expect(readArchiveFiles(zipSync({ large: new Uint8Array(8 * 1024 * 1024 + 1) }))).rejects.toThrow('8 MB')
})
it('fails honestly on corrupt archives and cancels terminated turns', async () => {
  await expect(readArchiveFiles(Buffer.from('not an archive'))).rejects.toThrow('无法解压')
  const controller = new AbortController()
  const pending = readArchiveFiles(zipSync({ 'SKILL.md': Buffer.from('# Test') }), controller.signal)
  controller.abort()
  await expect(pending).rejects.toThrow('取消')
})
