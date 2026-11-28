import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createMusicPlans } = require('../resources/music-workbench/music-plans')
const { registerMusicPlanActions } = require('../resources/music-workbench/music-plan-actions')
function sample() {
  const id = randomUUID()
  return { id, createdAt: '2020-01-01T00:00:00.000Z', approvedId: null,
    input: { script: '原始需求：风雨中的重逢', targetDurationSeconds: 60, inputMode: 'auto', apiKey: 'SECRET' },
    analysis: { title: '风雨中的重逢', workflowId: id, target_duration_seconds: 60,
      concept_options: [1, 2, 3].map(index => ({ id: `direction_${index}`, name: `方向 ${index}`, generation_prompt: `Original prompt ${index}`, original_generation_prompt: `Original prompt ${index}` })) }, trace: [] }
}
async function withPlans(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-plans-'))
  try {
    const store = createMusicPlans(root), workflows = new Map(), handlers = new Map()
    const loadSkills = vi.fn(async () => [])
    registerMusicPlanActions({ ipcMain: { handle: (name, handler) => handlers.set(name, handler) }, store, workflows, loadSkills })
    await run({ root, store, workflows, invoke: (name, input) => handlers.get(`music:${name}`)({}, input) })
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}
describe('durable music plans and editable prompts', () => {
  it('restores the complete plan, selected direction, edits and immutable original prompts after reopening', () => withPlans(async h => {
    const record = sample(); h.store.save(record); h.store.activate(record.id)
    expect(await h.invoke('approve-direction', { workflowId: record.id, directionId: 'direction_2' })).toEqual({ ok: true })
    expect(await h.invoke('plan-prompt', { workflowId: record.id, directionId: 'direction_2', prompt: 'User edited cello prompt' })).toEqual({ ok: true })
    const reopened = createMusicPlans(h.root), saved = reopened.read(record.id)
    expect(saved).toMatchObject({ createdAt: record.createdAt, input: { script: record.input.script }, approvedId: 'direction_2' })
    expect(saved.analysis.concept_options[1]).toMatchObject({ generation_prompt: 'User edited cello prompt', original_generation_prompt: 'Original prompt 2' })
    expect(saved.analysis.concept_options[0]).toEqual(record.analysis.concept_options[0])
    expect(JSON.stringify(saved)).not.toContain('SECRET')
    h.workflows.clear()
    expect(await h.invoke('plan-restore', record.id)).toMatchObject({ ok: true, record: saved })
    expect(h.workflows.get(record.id).approvedId).toBe('direction_2')
    expect(reopened.list()).toMatchObject({ activeId: record.id, entries: [{ id: record.id, approvedId: 'direction_2', directions: expect.any(Array) }] })
  }))
  it('retains old plans without a count or age limit and isolates damaged records', () => withPlans(async h => {
    for (let index = 0; index < 35; index++) h.store.save(sample())
    fs.writeFileSync(path.join(h.root, 'music-plans', `${randomUUID()}.json`), '{broken')
    expect(h.store.list()).toMatchObject({ unreadable: 1 })
    expect(h.store.list().entries).toHaveLength(35)
    expect(() => h.store.read('../escape')).toThrow()
  }))
  it('keeps the previous complete plan and selection if an atomic update fails', () => withPlans(async h => {
    const record = sample(); h.store.save(record)
    const before = h.store.read(record.id)
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('EPERM') })
    try { expect(await h.invoke('approve-direction', { workflowId: record.id, directionId: 'direction_3' })).toMatchObject({ ok: false }) }
    finally { rename.mockRestore() }
    expect(h.store.read(record.id)).toEqual(before)
    expect(h.workflows.get(record.id).approvedId).toBeNull()
    expect(fs.readdirSync(path.join(h.root, 'music-plans'))).toEqual([`${record.id}.json`])
  }))
  it('allows an empty editing draft but rejects oversized or unknown-direction edits', () => withPlans(async h => {
    const record = sample(); h.store.save(record)
    expect(await h.invoke('plan-prompt', { workflowId: record.id, directionId: 'direction_1', prompt: '' })).toEqual({ ok: true })
    expect(await h.invoke('plan-prompt', { workflowId: record.id, directionId: 'direction_1', prompt: 'x'.repeat(4101) })).toMatchObject({ ok: false })
    expect(await h.invoke('plan-prompt', { workflowId: record.id, directionId: 'missing', prompt: 'anything' })).toMatchObject({ ok: false })
    expect(h.store.read(record.id).analysis.concept_options[0]).toMatchObject({ generation_prompt: '', original_generation_prompt: 'Original prompt 1' })
  }))
  it('keeps successfully saved edits in memory even if remembering the active plan fails', () => withPlans(async h => {
    const record = sample(); h.store.save(record)
    const active = vi.spyOn(h.store, 'activate').mockImplementation(() => { throw new Error('state file locked') })
    try {
      expect(await h.invoke('plan-prompt', { workflowId: record.id, directionId: 'direction_1', prompt: 'First edit' })).toMatchObject({ ok: true, warning: expect.any(String) })
      expect(await h.invoke('plan-prompt', { workflowId: record.id, directionId: 'direction_2', prompt: 'Second edit' })).toMatchObject({ ok: true })
    } finally { active.mockRestore() }
    const saved = h.store.read(record.id)
    expect(saved.analysis.concept_options.map(item => item.generation_prompt)).toEqual(['First edit', 'Second edit', 'Original prompt 3'])
  }))
  it('deletes only the selected plan and rejects late edits that would resurrect it', () => withPlans(async h => {
    const first = sample(), second = sample(); h.store.save(first); h.store.save(second); h.store.activate(first.id)
    const audio = path.join(h.root, 'music.mp3'); fs.writeFileSync(audio, 'keep audio')
    expect((await h.invoke('plan-restore', first.id)).ok).toBe(true)
    expect(await h.invoke('plan-delete', first.id)).toEqual({ ok: true })
    expect(await h.invoke('plan-prompt', { workflowId: first.id, directionId: 'direction_1', prompt: 'late edit' })).toMatchObject({ ok: false, removed: true })
    expect(() => h.store.save(first)).toThrow('已删除')
    expect(h.store.list()).toMatchObject({ activeId: '', entries: [{ id: second.id }] })
    expect(fs.readFileSync(audio, 'utf8')).toBe('keep audio')
  }))
})
