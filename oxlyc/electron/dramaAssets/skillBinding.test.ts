import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { resolveDramaPromptSkill, resolveDramaSkill } from './skillBinding'
import { bundledOriginalSkillPath } from './originalSkill'
import { importNativeCanvasSkill, listNativeCanvasSkills, resolveNativeCanvasSkills } from '../ai/nativeCanvas/skills'
import { bundledDramaSkillId } from '../shared/dramaSkill'
import { loadCanvasCreativeSkill } from '../capabilityCore/canvasCreativeSkills'
import { beginCanvasAssistantTurn, scopedCanvasParams } from '../capabilityCore/canvasAssistantScope'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-skill-bind-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  vi.spyOn(app, 'getPath').mockReturnValue(root)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); fs.rmSync(root, { recursive: true, force: true }) })

it('lets an explicitly selected assistant turn read the shipped original entry and its editing rules', async () => {
  const scope = { projectId: 'drama-project', canvasId: 'canvas', skillId: bundledDramaSkillId }
  const release = beginCanvasAssistantTurn(scope)
  try {
    const params = scopedCanvasParams(scope, 'canvas.skill', { name: bundledDramaSkillId })
    const result = await loadCanvasCreativeSkill(params)
    expect(result.content).toContain('render_master_table.py')
    const file = 'references/04-editing-rules.md'
    expect(result.files).toContain(file)
    const reference = await loadCanvasCreativeSkill({ ...params, resource: file })
    expect(reference.content).toBe(fs.readFileSync(path.join(path.dirname(bundledOriginalSkillPath()), file), 'utf8'))
  } finally { release() }
})

it('uses the selected installed package, fingerprints its rules and verifies its original core', async () => {
  const original = path.dirname(bundledOriginalSkillPath())
  const copy = path.join(root, 'custom')
  fs.cpSync(original, copy, { recursive: true })
  fs.writeFileSync(path.join(copy, 'prompt-skill', 'style.md'), '角色定妆使用灰背景')
  const { skill } = importNativeCanvasSkill(copy)
  const info = await resolveDramaSkill(skill.id)
  expect(info.packagePrompt).toContain('角色定妆使用灰背景')
  expect(info.packageFingerprint).toMatch(/^[0-9a-f]{64}$/)
  expect((await resolveDramaSkill(skill.id, false)).packagePrompt).toBe('')
  const installed = resolveNativeCanvasSkills([skill.id])[0]
  fs.appendFileSync(path.join(path.dirname(installed.path), 'scripts', 'render_master_table.py'), '\n# changed')
  await expect(resolveDramaSkill(skill.id)).rejects.toThrow('不匹配')
})

it('reads the original writing package and fingerprints the paths and bytes of its nested examples', async () => {
  const source = path.join(root, 'prompt-rules')
  fs.mkdirSync(path.join(source, 'references'), { recursive: true })
  const rules = '# 定妆写词\n给出全身、中性姿势和纯色背景。'
  const example = '先写材质，再写磨损细节。'
  fs.writeFileSync(path.join(source, 'SKILL.md'), rules)
  fs.writeFileSync(path.join(source, 'references', '道具.txt'), example)
  const originalFingerprint = () => {
    const hash = createHash('sha256')
    for (const file of ['SKILL.md', 'references/道具.txt']) {
      const bytes = fs.readFileSync(path.join(source, file))
      hash.update(file).update('\0').update(createHash('sha256').update(bytes).digest('hex')).update('\0')
    }
    return hash.digest('hex')
  }
  const first = importNativeCanvasSkill(source).skill
  const resolved = await resolveDramaPromptSkill(first.id)
  expect(resolved.name).toBe(first.name)
  expect(resolved.rules).toContain(rules)
  expect(resolved.rules).toContain('references/道具.txt')
  expect(resolved.rules).toContain(example)
  expect(resolved.fingerprint).toBe(originalFingerprint())
  fs.appendFileSync(path.join(source, 'references', '道具.txt'), '\n保持磨损位置一致。')
  const second = importNativeCanvasSkill(source).skill
  expect((await resolveDramaPromptSkill(second.id)).fingerprint).toBe(originalFingerprint())
  expect((await resolveDramaPromptSkill(first.id)).fingerprint).toBe(resolved.fingerprint)
  expect(resolved.fingerprint).not.toBe(originalFingerprint())
})

it('keeps the imported folder name for writing material without a heading or metadata', () => {
  const source = path.join(root, '灰背景定妆')
  fs.mkdirSync(source)
  fs.writeFileSync(path.join(source, 'SKILL.md'), '人物定妆照使用中灰背景。')
  const { skill } = importNativeCanvasSkill(source)
  expect(skill.name).toBe('灰背景定妆')
  expect(listNativeCanvasSkills().find(item => item.id === skill.id)?.name).toBe(skill.name)
  expect(resolveDramaPromptSkill(skill.id).name).toBe(skill.name)
})
