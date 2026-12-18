import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readArchiveFiles } from '../../files/archiveReader'
import { NATIVE_SKILL_LIMITS as limits, type NativeSkillFile } from './skillFiles'
import { packSkillFolder } from './skillFolderArchive'
import { skillPackageFromFiles } from './skillPackage'
import { readSkillZip } from './skillZip'

const markdown = Buffer.from('---\nname: storyboard-demo\ndescription: 分镜示例\n---\n# 镜头一\n')
const prefix = path.join(os.tmpdir(), 'dopi-skill-folder-')
let sandbox: string, root: string

function put(relative: string, content: string | Buffer) {
  const file = path.join(root, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
  return file
}

beforeEach(() => {
  sandbox = fs.mkdtempSync(prefix)
  root = path.join(sandbox, '分镜示例')
  put('SKILL.md', markdown)
})

afterEach(() => {
  if (path.dirname(sandbox) !== path.dirname(prefix) || !sandbox.startsWith(prefix)) throw new Error('Unexpected test folder')
  fs.rmSync(sandbox, { recursive: true, force: true })
})

describe('canvas assistant Skill folder attachments', () => {
  it('round-trips a single package through both the chat reader and Skill ZIP importer without metadata or dependencies', async () => {
    const expected = new Map([
      ['SKILL.md', markdown],
      ['agents/openai.yaml', Buffer.from('display_name: 分镜大师\r\n')],
      ['references/第 1 幕/运镜.md', Buffer.from('升格，推近。')],
      ['assets/色板.bin', Buffer.from([0, 255, 128, 1])],
    ])
    for (const [name, bytes] of expected) put(name, bytes)
    for (const name of ['.git/config', '.env', 'node_modules/test/SKILL.md', 'references/Thumbs.db']) put(name, 'excluded')
    const { bytes, count } = packSkillFolder(root)
    expect(count).toBe(expected.size)
    const contents = (files: NativeSkillFile[]) => new Map(files.map(file => [file.relativePath, Buffer.from(file.bytes)]))
    expect(contents(readSkillZip(bytes))).toEqual(expected)
    const archive = await readArchiveFiles(bytes, undefined, '分镜示例.zip')
    const chat = skillPackageFromFiles(archive, '分镜示例.zip')
    expect(chat.name).toBe('storyboard-demo')
    expect(contents(chat.files)).toEqual(expected)
    expect(fs.readFileSync(path.join(root, '.env'), 'utf8')).toBe('excluded')
  })

  it('requires a root SKILL.md instead of recursively collecting a parent folder', () => {
    expect(() => packSkillFolder(sandbox)).toThrow('SKILL.md')
  })

  it('does not combine separate Skills into one ambiguous attachment', () => {
    put('another/SKILL.md', markdown)
    expect(() => packSkillFolder(root)).toThrow(/Skill|SKILL\.md/)
  })

  it('rejects malformed Skill metadata before preparing an attachment', () => {
    put('SKILL.md', '---\nname: unfinished\n')
    expect(() => packSkillFolder(root)).toThrow('YAML')
  })

  it('rejects a file that cannot be retained as a ZIP map entry', () => {
    put('__proto__', 'resource')
    expect(() => packSkillFolder(root)).toThrow('文件名')
  })

  it('rejects a junction at the drop root', () => {
    const link = path.join(sandbox, 'link')
    fs.symlinkSync(root, link, 'junction')
    expect(() => packSkillFolder(link)).toThrow('链接')
  })

  it('refuses a junction to a directory outside the selected Skill', () => {
    const outside = path.join(sandbox, 'sibling')
    fs.mkdirSync(outside)
    fs.writeFileSync(path.join(outside, 'sample.md'), 'outside')
    fs.symlinkSync(outside, path.join(root, 'references'), 'junction')
    expect(() => packSkillFolder(root)).toThrow(/链接|联接/)
  })

  it('does not include a hard-linked file from outside the Skill', () => {
    const outside = path.join(sandbox, 'sample.md')
    fs.writeFileSync(outside, 'outside')
    fs.linkSync(outside, path.join(root, 'reference.md'))
    expect(() => packSkillFolder(root)).toThrow('硬链接')
  })

  it.each([
    ['SKILL.md', limits.markdownBytes],
    ['assets/image.bin', limits.fileBytes],
  ] as const)('rejects oversized %s', (name, limit) => {
    fs.truncateSync(put(name, markdown), limit + 1)
    expect(() => packSkillFolder(root)).toThrow(/限制|超过/)
  })

  it('checks total uncompressed size even when the assets compress well', () => {
    for (let i = 0; i < limits.totalBytes / limits.fileBytes; i++) {
      fs.truncateSync(put('asset-' + i, ''), limits.fileBytes)
    }
    expect(() => packSkillFolder(root)).toThrow(/限制|超过/)
  })

  it('rejects a folder exceeding the entry limit', () => {
    for (let i = 0; i < limits.files; i++) put('file-' + i, 'x')
    expect(() => packSkillFolder(root)).toThrow(/数量|512/)
  })

  it('rejects relative paths exceeding the allowed depth', () => {
    put('d/'.repeat(limits.depth) + 'file.md', 'resource')
    expect(() => packSkillFolder(root)).toThrow('路径')
  })
})
