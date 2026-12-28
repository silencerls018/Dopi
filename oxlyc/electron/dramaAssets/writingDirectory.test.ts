import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { app } from 'electron'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { defaultDirectoryWritingSkillId, getWritingDirectory, importDirectoryWritingSkill, isDirectoryWritingSkill, listDirectoryWritingSkills, readDirectoryWritingSkill, setWritingDirectory } from './writingDirectory'
import { effectiveProjectPromptSkill, projectWritingInventory, removeProjectWritingSkill, setProjectPromptSkill } from './writingSettings'
import { writeDramaDocument } from './libraryStore'
import { bindWritingSkillPackage, readBoundWritingSkillPackage } from './writingSkillBinding'
import { importNativeCanvasSkill, listNativeCanvasSkills } from '../ai/nativeCanvas/skills'

let sandbox: string
let root: string
const entry = Buffer.from('---\nname: cinematic-director\ndescription: Movie prompts\n---\n# Director')

beforeEach(() => {
  sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-writing-sources-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(sandbox, 'settings'))
  root = path.join(sandbox, 'source')
  fs.mkdirSync(root)
  setWritingDirectory(root)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(sandbox, { recursive: true, force: true }) })

function freshProfile(name: string) {
  const settings = path.join(sandbox, name)
  vi.stubEnv('OXLYC_SETTINGS_DIR', settings)
  return path.join(settings, 'writing-skills')
}

it('provisions the complete bundled director in a new user profile, preserving replacements and deletions', () => {
  const directory = freshProfile('new-install')
  expect(getWritingDirectory()).toBe(directory)
  const [skill] = listDirectoryWritingSkills()
  expect(defaultDirectoryWritingSkillId()).toBe(skill.id)
  expect(projectWritingInventory(root, 'P')).toMatchObject({ projectDefault: '', hasWritingSelection: false })
  expect(effectiveProjectPromptSkill(root, 'P')).toBe('')
  const pkg = readDirectoryWritingSkill(skill.id)
  expect(pkg.name).toBe('cinematic-director')
  expect(pkg.files.map(file => file.relativePath)).toEqual(expect.arrayContaining(['SKILL.md', 'docs/philosophy.md', 'modules/attention.md', 'templates/portrait.md']))
  for (const file of pkg.files) {
    expect(Buffer.from(file.bytes)).toEqual(fs.readFileSync(path.join('resources/writing-skills/cinematic-director', file.relativePath)))
  }
  const portrait = path.join(directory, 'cinematic-director', 'templates', 'portrait.md')
  fs.writeFileSync(portrait, 'custom portrait')
  expect(readDirectoryWritingSkill(skill.id).files.find(file => file.relativePath === 'templates/portrait.md')!.bytes.toString()).toBe('custom portrait')
  fs.rmSync(directory, { recursive: true })
  expect(listDirectoryWritingSkills()).toEqual([])
  expect(fs.existsSync(directory)).toBe(true)
})

it('keeps a pre-existing director untouched on adoption, and never seeds a custom library', () => {
  expect(listDirectoryWritingSkills()).toEqual([])
  const directory = freshProfile('with-user-skill')
  const director = path.join(directory, 'cinematic-director')
  fs.mkdirSync(director, { recursive: true })
  fs.writeFileSync(path.join(director, 'SKILL.md'), '# User director\nmy rules')
  expect(readDirectoryWritingSkill(defaultDirectoryWritingSkillId()!).name).toBe('User director')
  expect(effectiveProjectPromptSkill(root, 'P')).toBe('')
  expect(fs.readdirSync(director)).toEqual(['SKILL.md'])
  fs.rmSync(director, { recursive: true })
  expect(defaultDirectoryWritingSkillId()).toBeUndefined()
})

it('keeps a portable default selection across user profiles and accepts old absolute IDs only at their original location', () => {
  const p1 = freshProfile('account-a')
  const [director] = listDirectoryWritingSkills()
  const fullPath = path.join(p1, director.fileName)
  const legacy = 'writing-dir:' + createHash('sha256').update(process.platform === 'win32' ? fullPath.toLowerCase() : fullPath).digest('hex')
  expect(director.id).not.toBe(legacy)
  expect(readDirectoryWritingSkill(legacy).name).toBe('cinematic-director')
  const settings = path.join(sandbox, 'project', '.oxlyc', 'drama-writing.json')
  fs.mkdirSync(path.dirname(settings), { recursive: true })
  fs.writeFileSync(settings, JSON.stringify({ projectId: 'P', skillId: legacy }))
  expect(effectiveProjectPromptSkill(path.join(sandbox, 'project'), 'P')).toBe(director.id)
  setProjectPromptSkill(path.join(sandbox, 'project'), 'P', legacy)
  freshProfile('account-b')
  expect(effectiveProjectPromptSkill(path.join(sandbox, 'project'), 'P')).toBe(director.id)
  expect(defaultDirectoryWritingSkillId()).toBe(director.id)
  expect(() => readDirectoryWritingSkill(legacy)).toThrow('重新选择')
})

it('uses the Skill saved with an imported breakdown until the project explicitly chooses another writing source', () => {
  fs.writeFileSync(path.join(root, 'ksrmj.md'), '---\nname: ksrmj\ndescription: Write a film still.\n---\n规则')
  const skill = listDirectoryWritingSkills().find(s => s.name === 'ksrmj')!
  expect(writeDramaDocument(sandbox, 'P', 0, { skillSource: { promptSkillId: skill.id, promptSource: 'ksrmj' } }).ok).toBe(true)
  expect(projectWritingInventory(sandbox, 'P')).toMatchObject({ projectDefault: skill.id, hasWritingSelection: true, inheritedFromImport: true })
  expect(effectiveProjectPromptSkill(sandbox, 'P')).toBe(skill.id)
  fs.renameSync(path.join(root, 'ksrmj.md'), path.join(root, 'renamed.md'))
  expect(projectWritingInventory(sandbox, 'P')).toMatchObject({ projectDefault: skill.id, inheritedFromImport: true, unavailable: true })
  setProjectPromptSkill(sandbox, 'P', '')
  expect(projectWritingInventory(sandbox, 'P')).toMatchObject({ projectDefault: '', hasWritingSelection: true })
  expect(projectWritingInventory(sandbox, 'P').inheritedFromImport).toBeUndefined()
})

it('can retry failed first-run provisioning and keeps competing first runs from reinstalling a deleted seed', () => {
  const directory = freshProfile('retry')
  const source = vi.spyOn(app, 'getAppPath').mockReturnValue(path.join(sandbox, 'missing-app'))
  expect(() => getWritingDirectory()).toThrow()
  expect(fs.readdirSync(directory)).toEqual([])
  source.mockRestore()

  const rename = fs.renameSync
  let competed = false
  vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (!competed && String(from).includes('.writing-skill-setup-')) {
      competed = true
      expect(defaultDirectoryWritingSkillId()).toBeTruthy()
      fs.rmSync(path.join(directory, 'cinematic-director'), { recursive: true })
    }
    rename(from, to)
  })
  expect(getWritingDirectory()).toBe(directory)
  expect(competed).toBe(true)
  expect(listDirectoryWritingSkills()).toEqual([])
})

it('lists folder, zip and .skill separately even with identical package names and content', () => {
  const files = { 'SKILL.md': entry, 'docs/camera.md': Buffer.from('camera'), 'templates/portrait.md': Buffer.from('portrait'),
    'modules/character.md': Buffer.from('character') }
  const folder = path.join(root, 'cinematic-director')
  for (const [name, bytes] of Object.entries(files)) {
    const destination = path.join(folder, name)
    fs.mkdirSync(path.dirname(destination), { recursive: true })
    fs.writeFileSync(destination, bytes)
  }
  const wrapped = Object.fromEntries(Object.entries(files).map(([name, bytes]) => ['cinematic-director/' + name, bytes]))
  const bytes = zipSync({ ...wrapped, '安装说明.txt': Buffer.from('unrelated outer README') })
  fs.writeFileSync(path.join(root, '摄影.ZIP'), bytes)
  fs.writeFileSync(path.join(root, '摄影.skill'), bytes)
  const entries = listDirectoryWritingSkills()
  expect(entries.map(item => item.source).sort()).toEqual(['folder', 'skill', 'zip'])
  expect(new Set(entries.map(item => item.id)).size).toBe(3)
  for (const item of entries) {
    expect(item.name).toBe('cinematic-director')
    expect(isDirectoryWritingSkill(item.id)).toBe(true)
    expect(readDirectoryWritingSkill(item.id).files.map(f => f.relativePath).sort()).toEqual(Object.keys(files).sort())
  }
  expect(defaultDirectoryWritingSkillId()).toBe(entries.find(item => item.source === 'folder')!.id)
})

it('re-reads replacements at the same path and never switches an old selection to a different directory', () => {
  const archive = path.join(root, 'project.skill')
  const pack = (text: string) => zipSync({ 'SKILL.md': entry, 'docs/rules.md': Buffer.from(text) })
  fs.writeFileSync(archive, pack('v1'))
  const [row] = listDirectoryWritingSkills()
  fs.writeFileSync(archive, pack('v2'))
  expect(listDirectoryWritingSkills()[0].id).toBe(row.id)
  const resource = readDirectoryWritingSkill(row.id).files.find(f => f.relativePath === 'docs/rules.md')!
  expect(Buffer.from(resource.bytes).toString()).toBe('v2')
  const other = path.join(sandbox, 'sibling')
  fs.mkdirSync(other)
  fs.copyFileSync(archive, path.join(other, 'project.skill'))
  setWritingDirectory(other)
  expect(getWritingDirectory()).toBe(fs.realpathSync(other))
  expect(listDirectoryWritingSkills()[0].id).not.toBe(row.id)
  expect(() => readDirectoryWritingSkill(row.id)).toThrow('请重新选择')
})

it('skips malformed, ambiguous, non-Skill and breakdown packages while retaining valid single-file .skill', () => {
  const put = (name: string, bytes: Uint8Array | string) => fs.writeFileSync(path.join(root, name), bytes)
  put('document.zip', zipSync({ 'readme.txt': Buffer.from('ordinary') }))
  put('multiple.zip', zipSync({ 'a/SKILL.md': entry, 'b/SKILL.md': entry }))
  put('bad.skill', 'unrelated data')
  put('breakdown.zip', zipSync({ 'SKILL.md': Buffer.from('---\nname: drama-master-table\n---\n# Analysis') }))
  put('illegal.zip', zipSync({ 'pkg/SKILL.md': entry, '../outside': entry }))
  put('notes.skill', '\uFEFF# 单文件写词\n保持胸像。')
  expect(listDirectoryWritingSkills().map(row => [row.name, row.fileName])).toEqual([['单文件写词', 'notes.skill']])
  expect(defaultDirectoryWritingSkillId()).toBeUndefined()
})

it('publishes folder and file imports, reuses unchanged copies, and preserves colliding names and originals', () => {
  const files = { 'SKILL.md': entry, 'references/style.md': Buffer.from('film grain') }
  const foreign = path.join(sandbox, 'incoming')
  fs.mkdirSync(path.join(foreign, 'camera', 'references'), { recursive: true })
  for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(foreign, 'camera', name), bytes)
  const zip = zipSync(files)
  fs.writeFileSync(path.join(foreign, 'movie.zip'), zip)
  fs.writeFileSync(path.join(foreign, 'movie.skill'), zip)
  fs.writeFileSync(path.join(foreign, 'SKILL.md'), entry)
  fs.writeFileSync(path.join(foreign, 'camera.json'), JSON.stringify({ version: 'oxlyc-skill-v1', files: { 'SKILL.md': '# Camera' } }))
  const plain = path.join(foreign, 'Portrait.md')
  fs.writeFileSync(plain, '# Portrait\nUse window light')
  const names = ['camera', 'movie.zip', 'movie.skill', 'SKILL.md', 'camera.json', 'Portrait.md']
  const ids = names.map(name => importDirectoryWritingSkill(path.join(foreign, name)))
  expect(new Set(ids).size).toBe(6)
  expect(listDirectoryWritingSkills().map(row => row.source).sort()).toEqual(['folder', 'json', 'markdown', 'markdown', 'skill', 'zip'])
  expect(names.map(name => importDirectoryWritingSkill(path.join(foreign, name)))).toEqual(ids)
  expect(importDirectoryWritingSkill(path.join(root, 'camera'))).toBe(ids[0])
  expect(readDirectoryWritingSkill(ids[0]).files.find(file => file.relativePath === 'references/style.md')?.bytes.toString()).toBe('film grain')
  expect(fs.readFileSync(path.join(root, 'movie.zip'))).toEqual(Buffer.from(zip))
  fs.writeFileSync(plain, '# Portrait\nUse different light')
  expect(importDirectoryWritingSkill(plain)).not.toBe(ids[5])
  expect(fs.readFileSync(path.join(root, 'Portrait.md'), 'utf8')).toContain('Use window light')
  expect(fs.readFileSync(path.join(root, 'Portrait (2).md'), 'utf8')).toContain('Use different light')
  const p1 = path.join(sandbox, 'p1'), p2 = path.join(sandbox, 'p2')
  setProjectPromptSkill(p1, 'P1', ids[5])
  setProjectPromptSkill(p2, 'P2', ids[5])
  const pinned = bindWritingSkillPackage(ids[5])
  removeProjectWritingSkill(p1, 'P1', ids[5])
  expect(listDirectoryWritingSkills().map(row => row.id)).not.toContain(ids[5])
  expect(effectiveProjectPromptSkill(p1, 'P1')).toBe('')
  expect(effectiveProjectPromptSkill(p2, 'P2')).toBe('')
  expect(readBoundWritingSkillPackage(pinned.id).files[0].bytes.toString()).toContain('Use window light')
  expect(fs.readFileSync(plain, 'utf8')).toContain('Use different light')
  expect(fs.existsSync(path.join(root, '.removed-writing-skills'))).toBe(true)
  expect(() => removeProjectWritingSkill(p1, 'P1', '../outside')).toThrow()
})

it('removes a legacy import from writing choices while preserving the ordinary canvas library', () => {
  const source = path.join(sandbox, 'legacy.skill')
  fs.writeFileSync(source, entry)
  const { skill } = importNativeCanvasSkill(source)
  setProjectPromptSkill(sandbox, 'P1', skill.id)
  const pinned = bindWritingSkillPackage(skill.id)
  removeProjectWritingSkill(sandbox, 'P1', skill.id)
  expect(projectWritingInventory(sandbox, 'P1')).toMatchObject({ hiddenInstalledIds: [skill.id], projectDefault: '' })
  expect(listNativeCanvasSkills()).toContainEqual(expect.objectContaining({ id: skill.id }))
  expect(readBoundWritingSkillPackage(pinned.id).name).toBe('cinematic-director')
  expect(() => setProjectPromptSkill(sandbox, 'P1', skill.id)).toThrow('移除')
})
