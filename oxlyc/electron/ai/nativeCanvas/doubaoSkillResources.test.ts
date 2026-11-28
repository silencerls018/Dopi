import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readDoubaoSkillResource } from './doubaoSkillResources'
const directories: string[] = []
function fixture() {
  const directory = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-doubao-resource-test-'))); directories.push(directory)
  const root = path.join(directory, 'skill'); fs.mkdirSync(path.join(root, 'references'), { recursive: true })
  fs.mkdirSync(path.join(root, 'scripts')); fs.writeFileSync(path.join(root, 'scripts', 'danger.ps1'), 'throw "MUST NEVER EXECUTE"')
  fs.writeFileSync(path.join(root, 'references', 'test.md'), '中文参考正文abcdef')
  fs.writeFileSync(path.join(directory, 'private.txt'), 'OUTSIDE')
  return { directory, root, selected: [{ id: 'selected', name: 'Selected', path: path.join(root, 'SKILL.md'), content: 'rules' }] }
}
afterEach(() => { for (const root of directories.splice(0)) if (path.dirname(root) === fs.realpathSync(os.tmpdir()) && path.basename(root).startsWith('oxlyc-doubao-resource-test-')) fs.rmSync(root, { recursive: true, force: true }) })
describe('Doubao selected-Skill text resource boundary', () => {
  it('lists selected package files and reads explicit text pages without executing scripts', () => {
    const f = fixture()
    expect(readDoubaoSkillResource(f.selected, { path: '.' }).content?.[0].text).toContain('scripts/danger.ps1')
    const page = JSON.parse(readDoubaoSkillResource(f.selected, { path: 'references/test.md', limit: 4 }).content![0].text!)
    expect(page).toMatchObject({ content: '中文参考', nextOffset: 4, complete: false, scriptsExecutable: false })
    expect(readDoubaoSkillResource(f.selected, { path: 'scripts/danger.ps1' }).content?.[0].text).toContain('MUST NEVER EXECUTE')
  })
  it('rejects traversal, absolute paths, Windows alternate streams, deselection and symlink escapes', () => {
    const f = fixture()
    for (const name of ['../private.txt', '/private.txt', 'C:/private.txt', 'references/../../private.txt', 'references\\test.md', 'references/test.md:secret'])
      expect(() => readDoubaoSkillResource(f.selected, { path: name })).toThrow('相对路径')
    expect(() => readDoubaoSkillResource([], { path: '.' })).toThrow('选中的 Skill')
    fs.symlinkSync(f.directory, path.join(f.root, 'escape'), 'junction')
    expect(() => readDoubaoSkillResource(f.selected, { path: 'escape/private.txt' })).toThrow('链接')
    expect(() => readDoubaoSkillResource(f.selected, { path: '.' })).toThrow('链接')
  })
  it('refuses binary and oversized resources, and invalid pagination', () => {
    const f = fixture()
    fs.writeFileSync(path.join(f.root, 'binary.bin'), Buffer.from([0xff, 0xfe, 0, 1]))
    fs.writeFileSync(path.join(f.root, 'large.md'), Buffer.alloc(2 * 1024 * 1024 + 1, 65))
    expect(() => readDoubaoSkillResource(f.selected, { path: 'binary.bin' })).toThrow('UTF-8')
    expect(() => readDoubaoSkillResource(f.selected, { path: 'large.md' })).toThrow('2 MiB')
    expect(() => readDoubaoSkillResource(f.selected, { path: 'references/test.md', limit: 32769 })).toThrow('分页参数')
  })
})
