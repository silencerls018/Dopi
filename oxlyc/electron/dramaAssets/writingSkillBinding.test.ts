import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { zipSync } from 'fflate'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { listNativeCanvasSkills, resolveNativeCanvasSkills } from '../ai/nativeCanvas/skills'
import { prepareNativeCanvasSkills } from '../ai/nativeCanvas/skillWorkspace'
import { resolveDramaPromptSkill } from './skillBinding'
import { listDirectoryWritingSkills, setWritingDirectory } from './writingDirectory'
import { bindWritingSkillPackage, readBoundWritingSkillPackage } from './writingSkillBinding'

let root: string, library: string, workspace: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-skill-binding-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  library = path.join(root, 'upload')
  workspace = path.join(root, 'session')
  fs.mkdirSync(library); fs.mkdirSync(workspace)
  setWritingDirectory(library)
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(root, { force: true, recursive: true }) })

const entry = Buffer.from('---\nname: reference-shot\ndescription: Write using the referenced frame.\n---\nRead references/frame.md when preparing a shot.')
const files: Record<string, Uint8Array> = {
  'SKILL.md': entry, 'references/frame.md': Buffer.from('Ask for assets/chart.bin.'), 'assets/chart.bin': Uint8Array.of(0xff, 0),
  'scripts/read.py': Buffer.from('print("original script")'), 'agents/openai.yaml': Buffer.from('interface: {}'),
}
it.each(['folder', 'zip', 'skill'])('binds a complete %s package, preserving the original snapshot when the source changes', kind => {
  const source = path.join(library, kind === 'folder' ? 'local' : 'local.' + kind)
  const replace = (contents: typeof files) => {
    if (kind !== 'folder') { fs.writeFileSync(source, zipSync(contents)); return }
    for (const [relative, bytes] of Object.entries(contents)) {
      const file = path.join(source, relative)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, bytes)
    }
  }
  replace(files)
  const [{ id }] = listDirectoryWritingSkills()
  const original = bindWritingSkillPackage(id)
  expect(original).toMatchObject({ id: expect.stringMatching(/^writing-bound:[a-f0-9]{64}$/), name: 'reference-shot' })
  expect(bindWritingSkillPackage(original.id, original.fingerprint)).toEqual(original)
  expect(listNativeCanvasSkills()).toEqual([])
  const mount = (bound: string) => prepareNativeCanvasSkills(resolveNativeCanvasSkills([bound]), workspace)[0]
  const current = mount(original.id)
  expect(current.path).toBe(path.join(workspace, '.agents', 'skills', 'reference-shot', 'SKILL.md'))
  expect(current.content).toBe(entry.toString())
  for (const [relative, bytes] of Object.entries(files)) {
    expect(fs.readFileSync(path.join(path.dirname(current.path), relative))).toEqual(Buffer.from(bytes))
  }
  const changed = { ...files, 'scripts/read.py': Buffer.from('print("updated script")') }
  replace(changed)
  const newer = bindWritingSkillPackage(id)
  expect(newer.id).not.toBe(original.id)
  expect(() => bindWritingSkillPackage(id, original.fingerprint)).toThrow('版本不同')
  expect(readBoundWritingSkillPackage(original.id).files.find(f => f.relativePath === 'scripts/read.py')?.bytes).toEqual(files['scripts/read.py'])
  expect(fs.readFileSync(path.join(path.dirname(mount(newer.id).path), 'scripts/read.py'))).toEqual(changed['scripts/read.py'])
})

it('accepts the historical text-material fingerprint for an unchanged legacy selection', () => {
  fs.writeFileSync(path.join(library, 'minimal.skill'), entry)
  const [{ id }] = listDirectoryWritingSkills()
  const old = resolveDramaPromptSkill(id).fingerprint
  const current = bindWritingSkillPackage(id, old)
  expect(current.fingerprint).not.toBe(old)
  fs.writeFileSync(path.join(library, 'minimal.skill'), Buffer.concat([entry, Buffer.from(' modified')]))
  expect(() => bindWritingSkillPackage(id, old)).toThrow('版本不同')
  expect(bindWritingSkillPackage(current.id, old)).toEqual(current)
})
