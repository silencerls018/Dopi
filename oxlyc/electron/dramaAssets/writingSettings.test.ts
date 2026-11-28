import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { importNativeCanvasSkill } from '../ai/nativeCanvas/skills'
import { getProjectPromptSkill, setProjectPromptSkill } from './writingSettings'

it('saves the writing default before a library exists and keeps two projects independent', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-writing-default-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(base, 'settings'))
  try {
    const a = path.join(base, 'a'), b = path.join(base, 'b'), pkg = path.join(base, 'writing')
    for (const dir of [a, b, pkg]) fs.mkdirSync(dir)
    fs.writeFileSync(path.join(pkg, 'SKILL.md'), '# 定妆词\n写实造型。')
    const { skill } = importNativeCanvasSkill(pkg)
    expect(getProjectPromptSkill(a, 'a')).toBeUndefined()
    setProjectPromptSkill(a, 'a', skill.id)
    expect(getProjectPromptSkill(a, 'a')).toBe(skill.id)
    expect(getProjectPromptSkill(b, 'b')).toBeUndefined()
    expect(fs.existsSync(path.join(a, '.oxlyc', 'drama-assets.json'))).toBe(false)
    expect(() => setProjectPromptSkill(a, 'a', 'missing')).toThrow()
    expect(getProjectPromptSkill(a, 'a')).toBe(skill.id)
    setProjectPromptSkill(a, 'a', '')
    expect(getProjectPromptSkill(a, 'a')).toBe('')
    expect(() => getProjectPromptSkill(a, 'b')).toThrow('项目')
  } finally { vi.unstubAllEnvs(); fs.rmSync(base, { recursive: true, force: true }) }
})
