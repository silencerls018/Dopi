import { describe, expect, it } from 'vitest'
import { zipSync } from 'fflate'
import { readSkillZip } from './skillZip'
import { NATIVE_SKILL_LIMITS } from './skillFiles'

const markdown = Buffer.from('# Writing\nWrite accurately.')
function centralOffsets(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const offsets: number[] = []
  for (let position = 0; position + 46 <= bytes.length; position++) {
    if (view.getUint32(position, true) === 0x02014b50) offsets.push(position)
  }
  return offsets
}
function setDeclaredSize(bytes: Uint8Array, size: number): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  for (const central of centralOffsets(bytes)) {
    view.setUint32(central + 24, size, true)
    const local = view.getUint32(central + 42, true)
    view.setUint32(local + 22, size, true)
  }
}

describe('native Skill ZIP boundary', () => {
  it.each(['../escape.md', '/absolute.md', 'C:/outside.md', 'folder\\..\\outside.md', 'folder/../../outside.md', 'file:stream', 'CON.txt', 'folder./file', 'folder /file'])('rejects unsafe path %s', unsafe => {
    const bytes = zipSync({ 'SKILL.md': markdown, [unsafe]: Buffer.from('bad') })
    expect(() => readSkillZip(bytes)).toThrow('不安全')
  })

  it('rejects Unix symbolic links before their targets can be materialized', () => {
    const bytes = zipSync({ 'SKILL.md': markdown, 'references/escape': [Buffer.from('/etc/passwd'), { os: 3, attrs: 0o120777 << 16 }] })
    expect(() => readSkillZip(bytes)).toThrow('符号链接')
  })

  it('rejects declared file and aggregate decompression bombs', () => {
    const tooLarge = zipSync({ 'SKILL.md': markdown })
    setDeclaredSize(tooLarge, NATIVE_SKILL_LIMITS.fileBytes + 1)
    expect(() => readSkillZip(tooLarge)).toThrow('解压体积')
    const total = zipSync(Object.fromEntries(['SKILL.md', 'a', 'b', 'c', 'd'].map(name => [name, markdown])))
    setDeclaredSize(total, NATIVE_SKILL_LIMITS.fileBytes)
    expect(() => readSkillZip(total)).toThrow('解压体积')
  })

  it('bounds actual inflation when the ZIP lies about its uncompressed size', () => {
    const bytes = zipSync({ 'SKILL.md': Buffer.alloc(1024 * 1024, 65) })
    setDeclaredSize(bytes, 1)
    expect(() => readSkillZip(bytes)).toThrow('解压体积')
  })

  it('rejects a file-count bomb before processing its directory', () => {
    const bytes = zipSync({ 'SKILL.md': markdown })
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    view.setUint16(bytes.length - 22 + 8, NATIVE_SKILL_LIMITS.files + 1, true)
    view.setUint16(bytes.length - 22 + 10, NATIVE_SKILL_LIMITS.files + 1, true)
    expect(() => readSkillZip(bytes)).toThrow('文件数量')
  })

  it('rejects aliases, file-directory collisions, and multiple skill roots', () => {
    expect(() => readSkillZip(zipSync({ 'SKILL.md': markdown, 'skill.md': markdown }))).toThrow('重名')
    expect(() => readSkillZip(zipSync({ 'SKILL.md': markdown, 'scripts': markdown, 'scripts/file.py': markdown }))).toThrow('冲突')
    expect(() => readSkillZip(zipSync({ 'one/SKILL.md': markdown, 'two/SKILL.md': markdown }))).toThrow('一个 Skill')
  })

  it('checks actual content CRC and local/central names', () => {
    const corrupted = zipSync({ 'SKILL.md': markdown }, { level: 0 })
    corrupted[30 + 'SKILL.md'.length] ^= 1
    expect(() => readSkillZip(corrupted)).toThrow('校验')
    const renamed = zipSync({ 'SKILL.md': markdown })
    renamed[30] = 'X'.charCodeAt(0)
    expect(() => readSkillZip(renamed)).toThrow('ZIP 格式')
  })

  it('accepts root ZIPs, binary resources, executable modes and UTF-8 filenames', () => {
    const bytes = zipSync({ 'SKILL.md': markdown, 'scripts/run.sh': [Buffer.from('echo ok'), { os: 3, attrs: 0o100755 << 16 }], 'references/人物.md': Buffer.from('人物'), 'assets/pixel.bin': Uint8Array.from([0, 128, 255]) })
    const files = readSkillZip(bytes)
    expect(files.find(file => file.relativePath === 'scripts/run.sh')?.executable).toBe(true)
    expect(files.some(file => file.relativePath === 'references/人物.md')).toBe(true)
    expect([...files.find(file => file.relativePath === 'assets/pixel.bin')!.bytes]).toEqual([0, 128, 255])
  })

  it.each([new Uint8Array(), Uint8Array.from([1, 2, 3]), zipSync({ 'missing.txt': markdown })])('rejects broken or missing-Skill archives', bytes => {
    expect(() => readSkillZip(bytes)).toThrow()
  })
})
