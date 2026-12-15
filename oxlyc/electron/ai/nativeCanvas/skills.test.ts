import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { zipSync } from 'fflate'
import { deleteNativeCanvasSkill, importNativeCanvasSkill, listNativeCanvasSkills, renameNativeCanvasSkill, resolveNativeCanvasSkills } from './skills'
import { NATIVE_SKILL_LIMITS } from './skillFiles'
import { LEGACY_NATIVE_CANVAS_SKILL_IDS } from '../../shared/nativeCanvas'

let fixture: string
const markdown = Buffer.from('---\nname: custom-writing\ndescription: 按原文写作\n---\n# Custom\n保留台词原文。\n')
beforeEach(() => {
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-canvas-skills-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(fixture, 'settings'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  if (path.dirname(fixture) !== path.resolve(os.tmpdir()) || !path.basename(fixture).startsWith('oxlyc-native-canvas-skills-')) throw new Error('Unexpected test directory')
  fs.rmSync(fixture, { recursive: true, force: true })
})
function write(relative: string, content: string | Uint8Array): string {
  const target = path.join(fixture, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
  return target
}

describe('native canvas Skill library', () => {
  it('stores display names per import and leaves original packages and runtime names unchanged', () => {
    const source = write('source/SKILL.md', markdown)
    const first = importNativeCanvasSkill(source).skill, second = importNativeCanvasSkill(source).skill
    const resolved = resolveNativeCanvasSkills([first.id, second.id])
    const name = '分镜 / 甲 🎬'
    expect(renameNativeCanvasSkill(first.id, ' ' + name + ' ')).toEqual({ ...first, displayName: name })
    expect(listNativeCanvasSkills()).toContainEqual(second)
    expect(renameNativeCanvasSkill(second.id, name)).toEqual({ ...second, displayName: name })
    expect(listNativeCanvasSkills()).toEqual(expect.arrayContaining([{ ...first, displayName: name }, { ...second, displayName: name }]))
    expect(resolveNativeCanvasSkills([first.id, second.id])).toEqual(resolved)
    for (const file of [source, ...resolved.map(item => item.path)]) expect(fs.readFileSync(file)).toEqual(markdown)
    expect(renameNativeCanvasSkill(first.id, '')).toEqual(first)
    expect(renameNativeCanvasSkill(second.id, second.name)).toEqual(second)
    expect(listNativeCanvasSkills()).toEqual(expect.arrayContaining([first, second]))
  })

  it('rejects invalid display names and unsupported imports without losing a previous name', () => {
    const { skill } = importNativeCanvasSkill(write('plain/SKILL.md', '# 原始名称\n普通内容'))
    const [before] = resolveNativeCanvasSkills([skill.id])
    const displayName = '哦'.repeat(120)
    renameNativeCanvasSkill(skill.id, displayName)
    for (const name of [displayName + '哦', '双\n行', '无\0效']) expect(() => renameNativeCanvasSkill(skill.id, name)).toThrow('显示名称')
    for (const id of ['builtin:text-writing', 'user:../../outside', 'user:00000000-0000-0000-0000-000000000000']) {
      expect(() => renameNativeCanvasSkill(id, '别名')).toThrow()
    }
    expect(listNativeCanvasSkills()).toEqual([{ ...skill, displayName }])
    expect(resolveNativeCanvasSkills([skill.id])).toEqual([before])
    deleteNativeCanvasSkill(skill.id)
    expect(() => renameNativeCanvasSkill(skill.id, '别名')).toThrow('已不存在')
    expect(listNativeCanvasSkills()).toEqual([])
  })

  it('falls back to the original name on unreadable metadata and refuses linked display names', () => {
    const { skill } = importNativeCanvasSkill(write('plain/SKILL.md', markdown))
    const file = path.join(fixture, 'settings/native-canvas-skills/user', skill.id.slice(5), 'display-name.json')
    for (const invalid of ['{', '42', '"too long"' + ' '.repeat(1024)]) {
      fs.writeFileSync(file, invalid)
      expect(listNativeCanvasSkills()).toEqual([skill])
    }
    const restored = renameNativeCanvasSkill(skill.id, '展示名')
    expect(listNativeCanvasSkills()).toEqual([restored])
    renameNativeCanvasSkill(skill.id, '')
    const outside = write('outside/name.json', '"外部文件"')
    fs.symlinkSync(path.dirname(outside), file, process.platform === 'win32' ? 'junction' : 'dir')
    expect(listNativeCanvasSkills()).toEqual([skill])
    for (const value of ['新别名', '']) expect(() => renameNativeCanvasSkill(skill.id, value)).toThrow('显示名称文件无效')
    expect(fs.readFileSync(outside, 'utf8')).toBe('"外部文件"')
  })

  it('removes only the imported copy from discovery and preserves the source and other imports', () => {
    const source = write('source/SKILL.md', markdown)
    const first = importNativeCanvasSkill(source).skill, second = importNativeCanvasSkill(source).skill
    deleteNativeCanvasSkill(first.id)
    expect(listNativeCanvasSkills().map(skill => skill.id)).not.toContain(first.id)
    expect(listNativeCanvasSkills().map(skill => skill.id)).toContain(second.id)
    expect(() => resolveNativeCanvasSkills([first.id])).toThrow('已不存在')
    expect(fs.readFileSync(source)).toEqual(markdown)
    expect(fs.readdirSync(path.join(fixture, 'settings/native-canvas-skills/.deleted'))).toHaveLength(1)
    expect(() => deleteNativeCanvasSkill(first.id)).not.toThrow()
    for (const id of ['builtin:text-writing', '../../outside', 'user:../../outside']) expect(() => deleteNativeCanvasSkill(id)).toThrow()
  })

  it('does not list or initialize retired basic presets during normal discovery and imports', () => {
    expect(listNativeCanvasSkills()).toEqual([])
    const source = write('incoming/SKILL.md', markdown)
    const imported = importNativeCanvasSkill(source).skill
    expect(listNativeCanvasSkills()).toEqual([imported])
    expect(fs.existsSync(path.join(fixture, 'settings/native-canvas-skills/builtin'))).toBe(false)
    expect(fs.existsSync(path.join(fixture, 'settings', 'skills'))).toBe(false)
  })

  it('resolves old queued builtin IDs lazily without restoring them to the menu or replacing customized files', () => {
    const root = path.join(fixture, 'settings/native-canvas-skills/builtin')
    const first = resolveNativeCanvasSkills(['builtin:canvas-organize'])[0]
    expect(fs.readFileSync(first.path, 'utf8')).toContain('name: canvas-organize')
    expect(fs.existsSync(path.join(root, 'text-writing'))).toBe(false)
    const customized = '---\nname: customized-organize\ndescription: 用户保留的规则\n---\n保留原有自定义正文。\n'
    fs.writeFileSync(first.path, customized)
    expect(listNativeCanvasSkills()).toEqual([])
    const restored = resolveNativeCanvasSkills([...LEGACY_NATIVE_CANVAS_SKILL_IDS])
    expect(restored[0]).toEqual({ id: 'builtin:canvas-organize', name: 'customized-organize', path: first.path })
    expect(fs.readFileSync(first.path, 'utf8')).toBe(customized)
    expect(fs.readFileSync(restored[1].path, 'utf8')).toContain('name: text-writing')
    expect(listNativeCanvasSkills()).toEqual([])
  })

  it('keeps a user-imported package even when it has a retired builtin name', () => {
    const source = write('custom/SKILL.md', '---\nname: text-writing\ndescription: 我的写作规则\n---\n我的自定义正文。')
    const imported = importNativeCanvasSkill(source).skill
    expect(listNativeCanvasSkills()).toEqual([imported])
    expect(imported).toMatchObject({ name: 'text-writing', source: 'user' })
    expect(fs.readFileSync(resolveNativeCanvasSkills([imported.id])[0].path, 'utf8')).toBe(fs.readFileSync(source, 'utf8'))
  })

  it('imports a single SKILL.md without overwriting source or same-name imports', () => {
    const source = write('incoming/SKILL.md', markdown)
    const first = importNativeCanvasSkill(source).skill
    fs.writeFileSync(source, markdown.toString().replace('保留台词原文', '新增用户版本'))
    const second = importNativeCanvasSkill(source).skill
    expect(first.id).not.toBe(second.id)
    expect(first.name).toBe(second.name)
    expect(first.description).toBe('按原文写作')
    const resolved = resolveNativeCanvasSkills([first.id, second.id, first.id])
    expect(resolved).toHaveLength(2)
    expect(fs.readFileSync(resolved[0].path, 'utf8')).toContain('保留台词原文')
    expect(fs.readFileSync(resolved[1].path, 'utf8')).toContain('新增用户版本')
    expect(fs.readFileSync(source, 'utf8')).toContain('新增用户版本')
    expect(listNativeCanvasSkills().filter(skill => skill.source === 'user')).toHaveLength(2)
  })

  it('preserves directory scripts, references and binary assets without running scripts', () => {
    write('incoming/SKILL.md', markdown)
    write('incoming/scripts/run.py', 'raise RuntimeError("must not execute")')
    write('incoming/references/guide.md', '# Guide')
    write('incoming/assets/logo.png', Uint8Array.from([137, 80, 78, 71, 0, 255]))
    const { skill } = importNativeCanvasSkill(path.join(fixture, 'incoming'))
    expect(skill.hasScripts).toBe(true)
    const root = path.dirname(resolveNativeCanvasSkills([skill.id])[0].path)
    expect(fs.readFileSync(path.join(root, 'scripts/run.py'), 'utf8')).toContain('must not execute')
    expect(fs.readFileSync(path.join(root, 'references/guide.md'), 'utf8')).toBe('# Guide')
    expect([...fs.readFileSync(path.join(root, 'assets/logo.png'))]).toEqual([137, 80, 78, 71, 0, 255])
  })

  it('imports a standard ZIP with a single top-level Skill folder', () => {
    const source = write('skill.zip', zipSync({ 'writing/SKILL.md': markdown, 'writing/scripts/run.py': Buffer.from('print("hi")'), 'writing/assets/image.bin': Uint8Array.from([0, 255]) }))
    const { skill } = importNativeCanvasSkill(source)
    const root = path.dirname(resolveNativeCanvasSkills([skill.id])[0].path)
    expect(skill.hasScripts).toBe(true)
    expect(fs.existsSync(path.join(root, 'scripts/run.py'))).toBe(true)
    expect([...fs.readFileSync(path.join(root, 'assets/image.bin'))]).toEqual([0, 255])
  })

  it('imports a legacy Oxlyc JSON text package', () => {
    const source = write('old.json', JSON.stringify({ version: 'oxlyc-skill-v1', dirName: 'original', files: { 'SKILL.md': markdown.toString(), 'reference.txt': 'Existing notes' } }))
    const { skill } = importNativeCanvasSkill(source)
    expect(skill.name).toBe('custom-writing')
    const root = path.dirname(resolveNativeCanvasSkills([skill.id])[0].path)
    expect(fs.readFileSync(path.join(root, 'reference.txt'), 'utf8')).toBe('Existing notes')
  })

  it('adapts ordinary Chinese Markdown for native loading while preserving the exact original package', () => {
    const original = Buffer.from('# 中文写作\r\n\r\n请保留这段台词：你好。\r\n')
    write('plain/SKILL.md', original)
    write('plain/references/台词.md', '原始台词')
    write('plain/scripts/run.py', 'print("original")')
    const { skill } = importNativeCanvasSkill(path.join(fixture, 'plain'))
    const resolved = resolveNativeCanvasSkills([skill.id])[0]
    expect(resolved.name).toBe('中文写作')
    expect(resolved.path).toContain(`${path.sep}runtime${path.sep}`)
    const wrapper = fs.readFileSync(resolved.path, 'utf8')
    expect(wrapper).toMatch(/^---\nname: "中文写作"\ndescription: /)
    expect(wrapper.endsWith(original.toString())).toBe(true)
    expect(fs.readFileSync(path.join(path.dirname(resolved.path), 'references/台词.md'), 'utf8')).toBe('原始台词')
    const originalPath = path.join(fixture, 'settings/native-canvas-skills/user', skill.id.slice(5), 'package/SKILL.md')
    expect(fs.readFileSync(originalPath).equals(original)).toBe(true)
    expect(fs.readFileSync(path.join(fixture, 'plain/SKILL.md')).equals(original)).toBe(true)
    expect(resolveNativeCanvasSkills([skill.id])[0].path).toBe(resolved.path)
  })

  it('adapts incomplete metadata without changing its original frontmatter', () => {
    const original = '---\nname: existing-name\ncustom: keep-me\n---\n# 中文标题\n'
    const { skill } = importNativeCanvasSkill(write('incomplete/SKILL.md', original))
    const resolved = resolveNativeCanvasSkills([skill.id])[0]
    expect(resolved.path).toContain(`${path.sep}runtime${path.sep}`)
    expect(fs.readFileSync(resolved.path, 'utf8')).toContain(original)
    expect(skill.description).toBe('用户导入的 existing-name Skill。')
  })

  it('returns the original path for complete native metadata, including Chinese names', () => {
    const original = '---\nname: 中文技能\ndescription: 中文描述\n---\n完整正文。'
    const { skill } = importNativeCanvasSkill(write('complete/SKILL.md', original))
    const resolved = resolveNativeCanvasSkills([skill.id])[0]
    expect(resolved.path).toContain(`${path.sep}package${path.sep}`)
    expect(fs.readFileSync(resolved.path, 'utf8')).toBe(original)
  })

  it('rejects external IDs and missing imports instead of resolving arbitrary paths', () => {
    for (const id of ['../../outside', 'builtin:../../outside', 'user:../../outside', 'builtin:toString', 'user:00000000-0000-0000-0000-000000000000']) {
      expect(() => resolveNativeCanvasSkills([id])).toThrow()
    }
    expect(() => resolveNativeCanvasSkills(Array(33).fill('builtin:text-writing'))).toThrow('32')
  })

  it('rejects directory junctions including an imported library path changed into a junction', () => {
    write('outside/SKILL.md', markdown)
    write('incoming/SKILL.md', markdown)
    fs.symlinkSync(path.join(fixture, 'outside'), path.join(fixture, 'incoming', 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => importNativeCanvasSkill(path.join(fixture, 'incoming'))).toThrow('符号链接')
    const { skill } = importNativeCanvasSkill(path.join(fixture, 'outside'))
    const packageRoot = path.dirname(resolveNativeCanvasSkills([skill.id])[0].path)
    fs.symlinkSync(path.join(fixture, 'outside'), path.join(packageRoot, 'escape'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => resolveNativeCanvasSkills([skill.id])).toThrow('符号链接')
    expect(listNativeCanvasSkills().some(item => item.id === skill.id)).toBe(false)
  })

  it('rejects a symlinked library root and leaves the target untouched', () => {
    fs.mkdirSync(path.join(fixture, 'settings'))
    fs.mkdirSync(path.join(fixture, 'outside'))
    fs.symlinkSync(path.join(fixture, 'outside'), path.join(fixture, 'settings/native-canvas-skills'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => listNativeCanvasSkills()).toThrow('符号链接')
    expect(fs.readdirSync(path.join(fixture, 'outside'))).toEqual([])
  })

  it('rejects oversize files before copying and leaves no partial import', () => {
    write('incoming/SKILL.md', markdown)
    const large = write('incoming/assets/large.bin', '')
    fs.truncateSync(large, NATIVE_SKILL_LIMITS.fileBytes + 1)
    expect(() => importNativeCanvasSkill(path.join(fixture, 'incoming'))).toThrow('体积')
    expect(listNativeCanvasSkills().filter(skill => skill.source === 'user')).toEqual([])
  })

  it('rejects missing content, invalid UTF-8 and malformed metadata', () => {
    expect(() => importNativeCanvasSkill(write('empty/SKILL.md', '   '))).toThrow('正文')
    expect(() => importNativeCanvasSkill(write('encoding/SKILL.md', Uint8Array.from([255, 254])))).toThrow('UTF-8')
    expect(() => importNativeCanvasSkill(write('yaml/SKILL.md', '---\nname: [broken\n---\nBody'))).toThrow('YAML')
    expect(() => importNativeCanvasSkill(write('unfinished/SKILL.md', '---\nname: broken\nBody'))).toThrow('结束分隔线')
  })
})
