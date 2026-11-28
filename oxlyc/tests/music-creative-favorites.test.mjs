import { describe, it, expect, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { createCreativeFavorites, registerCreativeFavoriteActions } = require('../resources/music-workbench/creative-favorites')
const { createMusicPlans } = require('../resources/music-workbench/music-plans')
const { registerMusicPlanActions } = require('../resources/music-workbench/music-plan-actions')
async function fixture(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'music-creative-'))
  try {
    const plans = createMusicPlans(root), store = createCreativeFavorites(root), handlers = new Map(), workflows = new Map()
    const ipcMain = { handle: (name, fn) => handlers.set(name, fn) }
    const actions = registerMusicPlanActions({ ipcMain, store: plans, workflows, loadSkills: async () => [] })
    registerCreativeFavoriteActions({ ipcMain, store, ...actions, emit: vi.fn() })
    const id = randomUUID(), record = { id, createdAt: new Date().toISOString(), input: { script: '原始剧本', targetDurationSeconds: 60, apiKey: 'NEVER-PERSIST' },
      analysis: { title: '场景配乐', workflowId: id, concept_options: [1, 2, 3].map(index => ({ id: `d${index}`, name: `方向${index}`,
        generation_prompt: `Prompt ${index}`, original_generation_prompt: `Prompt ${index}`, force_instrumental: false })) } }
    actions.persist(record)
    await run({ root, store, plans, record, invoke: (name, input) => handlers.get(`music:${name}`)({}, input) })
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
}
describe('independent direction and prompt favorites', () => {
  it('keeps all three directions and edited prompts usable after deleting their source plan and restarting', () => fixture(async h => {
    for (const direction of h.record.analysis.concept_options) {
      const input = { kind: 'direction', workflowId: h.record.id, directionId: direction.id }
      const first = await h.invoke('creative-favorites-add', input), again = await h.invoke('creative-favorites-add', input)
      expect(first.ok).toBe(true); expect(again.item.id).toBe(first.item.id)
    }
    const { item: prompt } = await h.invoke('creative-favorites-add', { kind: 'prompt', workflowId: h.record.id, directionId: 'd3', prompt: 'My edited prompt', durationSeconds: 15, forceInstrumental: false })
    await h.invoke('plan-prompt', { workflowId: h.record.id, directionId: 'd3', prompt: 'Later edit' })
    await h.invoke('plan-delete', h.record.id)
    const reopened = createCreativeFavorites(h.root)
    expect(reopened.list()).toHaveLength(4)
    expect(JSON.stringify(reopened.list())).not.toContain('NEVER-PERSIST')
    const restored = await h.invoke('creative-favorites-use', { id: prompt.id })
    expect(restored.ok).toBe(true)
    expect(restored.planId).not.toBe(h.record.id)
    const plan = h.plans.read(restored.planId)
    expect(plan).toMatchObject({ approvedId: 'd3', input: { script: '原始剧本', targetDurationSeconds: 15 } })
    expect(plan.analysis.concept_options[2]).toMatchObject({ generation_prompt: 'My edited prompt', force_instrumental: false })
    expect(plan.analysis.concept_options).toHaveLength(3)
    const third = reopened.list().find(item => item.kind === 'direction' && item.directionId === 'd3')
    const reused = await h.invoke('creative-favorites-use', { id: third.id })
    expect(h.plans.read(reused.planId).analysis.concept_options[2].generation_prompt).toBe('Prompt 3')
    expect(await h.invoke('creative-favorites-remove', { id: third.id })).toEqual({ ok: true })
    expect(reopened.list()).toHaveLength(3)
    expect(h.plans.read(reused.planId)).toBeTruthy()
  }))
  it('preserves prior favorites on invalid input, corrupt data, and failed atomic writes', () => fixture(async h => {
    const input = { kind: 'direction', workflowId: h.record.id, directionId: 'd3' }
    await h.invoke('creative-favorites-add', input)
    const file = path.join(h.root, 'music-creative-favorites.json'), before = fs.readFileSync(file, 'utf8')
    expect(await h.invoke('creative-favorites-add', { ...input, kind: 'prompt', prompt: '', durationSeconds: 60 })).toMatchObject({ ok: false })
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('disk full') })
    try { expect(await h.invoke('creative-favorites-add', { ...input, directionId: 'd2' })).toMatchObject({ ok: false }) }
    finally { rename.mockRestore() }
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    fs.writeFileSync(file, '{broken')
    expect(await h.invoke('creative-favorites-add', input)).toMatchObject({ ok: false, error: expect.stringContaining('原文件已保留') })
    expect(fs.readFileSync(file, 'utf8')).toBe('{broken')
  }))
})
