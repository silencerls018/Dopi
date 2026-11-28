import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { importNativeCanvasSkill, resolveNativeCanvasSkills } from './skills'
import { prepareNativeCanvasSkills } from './skillWorkspace'

let fixture: string, workspace: string
const markdown = '---\nname: reference-writer\ndescription: Read the bundled reference before writing.\n---\n# Reference writer\nRead [notes](references/notes.md).\n'
function write(relative: string, value: string | Uint8Array): string {
  const target = path.join(fixture, relative)
  fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, value)
  return target
}
function importPackage(folder = 'incoming') {
  write(`${folder}/SKILL.md`, markdown)
  write(`${folder}/references/notes.md`, '# Bundled reference\nKeep original dialogue.')
  write(`${folder}/scripts/main.py`, 'raise RuntimeError("must not execute during materialization")')
  write(`${folder}/assets/file.bin`, Uint8Array.from([0, 255, 1]))
  return resolveNativeCanvasSkills([importNativeCanvasSkill(path.join(fixture, folder)).skill.id])
}
beforeEach(() => {
  fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-skill-workspace-'))
  workspace = path.join(fixture, 'workspace'); fs.mkdirSync(workspace)
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(fixture, 'settings'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  if (path.dirname(fixture) !== path.resolve(os.tmpdir()) || !path.basename(fixture).startsWith('oxlyc-skill-workspace-')) throw new Error('Unexpected fixture')
  fs.rmSync(fixture, { recursive: true, force: true })
})

describe('selected native Skills in the agent workspace', () => {
  it('materializes full packages in a discoverable directory without changing imports or running scripts', () => {
    const source = importPackage(), sourceBytes = fs.readFileSync(source[0].path)
    const prepared = prepareNativeCanvasSkills(source, workspace)
    expect(prepared[0].path).toContain(path.join(workspace, '.agents', 'skills'))
    expect(prepared[0].content).toBe(markdown)
    const root = path.dirname(prepared[0].path)
    expect(fs.readFileSync(path.join(root, 'references/notes.md'), 'utf8')).toContain('Keep original dialogue.')
    expect(fs.readFileSync(path.join(root, 'scripts/main.py'), 'utf8')).toContain('must not execute')
    expect([...fs.readFileSync(path.join(root, 'assets/file.bin'))]).toEqual([0, 255, 1])
    expect(fs.readFileSync(source[0].path).equals(sourceBytes)).toBe(true)
    expect(prepareNativeCanvasSkills(source, workspace)).toEqual(prepared)
    expect(fs.existsSync(path.join(workspace, '.oxlyc-skill-archive'))).toBe(false)
  })
  it('archives deselected copies and their generated outputs outside discovery while preserving unrelated Skills', () => {
    const source = importPackage(), prepared = prepareNativeCanvasSkills(source, workspace)
    fs.writeFileSync(path.join(path.dirname(prepared[0].path), 'generated.txt'), 'user deliverable')
    write('workspace/.agents/skills/user-kept/SKILL.md', '# User-owned Skill')
    expect(prepareNativeCanvasSkills([], workspace)).toEqual([])
    expect(fs.existsSync(prepared[0].path)).toBe(false)
    expect(fs.readdirSync(path.join(workspace, '.agents/skills'))).toEqual(['user-kept'])
    const archiveRoot = path.join(workspace, '.oxlyc-skill-archive')
    const archive = path.join(archiveRoot, fs.readdirSync(archiveRoot)[0])
    expect(fs.readFileSync(path.join(archive, 'generated.txt'), 'utf8')).toBe('user deliverable')
    expect(fs.readFileSync(source[0].path, 'utf8')).toBe(markdown)
  })
  it('restores the selected package from its library and archives modified working resources', () => {
    const source = importPackage(), prepared = prepareNativeCanvasSkills(source, workspace)
    const resource = path.join(path.dirname(prepared[0].path), 'references/notes.md')
    fs.writeFileSync(resource, 'modified working copy')
    prepareNativeCanvasSkills(source, workspace)
    expect(fs.readFileSync(resource, 'utf8')).toContain('Keep original dialogue.')
    const archiveRoot = path.join(workspace, '.oxlyc-skill-archive')
    const archive = path.join(archiveRoot, fs.readdirSync(archiveRoot)[0])
    expect(fs.readFileSync(path.join(archive, 'references/notes.md'), 'utf8')).toBe('modified working copy')
  })
  it('keeps same-name imports distinct and retains compatible text for plain Markdown', () => {
    const first = importPackage('first'), second = importPackage('second')
    const plain = write('plain/SKILL.md', '# 中文技能\n精确保留原文。')
    const other = resolveNativeCanvasSkills([importNativeCanvasSkill(plain).skill.id])
    const prepared = prepareNativeCanvasSkills([...first, ...second, ...other], workspace)
    expect(new Set(prepared.map(skill => skill.path)).size).toBe(3)
    expect(prepared[2].content).toMatch(/^---\nname:/)
    expect(prepared[2].content).toContain(fs.readFileSync(plain, 'utf8'))
  })
  it('refuses symlinked workspace catalogs and leaves their targets untouched', () => {
    const source = importPackage()
    fs.mkdirSync(path.join(fixture, 'outside'))
    fs.symlinkSync(path.join(fixture, 'outside'), path.join(workspace, '.agents'), process.platform === 'win32' ? 'junction' : 'dir')
    expect(() => prepareNativeCanvasSkills(source, workspace)).toThrow('链接')
    expect(fs.readdirSync(path.join(fixture, 'outside'))).toEqual([])
  })
  it('rejects a forged ownership manifest without moving external files', () => {
    const source = importPackage()
    write('workspace/.agents/oxlyc-native-skills.json', JSON.stringify({ version: 1, entries: ['../../outside'] }))
    write('outside/important.txt', 'keep')
    expect(() => prepareNativeCanvasSkills(source, workspace)).toThrow('清单')
    expect(fs.readFileSync(path.join(fixture, 'outside/important.txt'), 'utf8')).toBe('keep')
  })
  it('does not overwrite a preexisting user directory at the computed name', () => {
    const source = importPackage()
    const name = `oxlyc-native-${crypto.createHash('sha256').update(source[0].id).digest('hex').slice(0, 24)}`
    const file = write(`workspace/.agents/skills/${name}/SKILL.md`, 'original user work')
    expect(() => prepareNativeCanvasSkills(source, workspace)).toThrow('同名用户目录')
    expect(fs.readFileSync(file, 'utf8')).toBe('original user work')
  })
})
