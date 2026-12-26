import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import { requireAnalysis, runProjectDramaAnalysis } from './projectAnalysis'
import { saveAnalysisTask } from './analysisStore'

it('revalidates an explicitly resubmitted pre-upgrade draft without advancing twice', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-prior-draft-'))
  const projectId = 'prior-draft'
  const quote = '林青抱住儿子程远。'
  const attachment = { attachmentId: 'script', attachmentUrl: 'oxlyc-local://asset/prior-draft/assets/imported/script.txt',
    title: '旧车站', script: '场 1 旧车站寄存处 内景 日\n门开了。\n' + quote + '\n场 2 车厢 内景 日\n灯亮了。', assertActive() {} }
  const run = (args: Record<string, unknown>) => runProjectDramaAnalysis(root, projectId, args, true, attachment)
  try {
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
    fs.mkdirSync(path.join(root, '.oxlyc'))
    const { taskId } = await run({ action: 'start', mode: 'analysis', attachmentId: 'script', promptSkill: '' })
    const task = requireAnalysis(root, projectId, taskId)
    const unitId = task.units[0].id
    const payload = {
      meta: { character_relations: [{ from: 'L', to: 'C', label: '母子', sceneId: '1', quote, direction: 'mutual' }] },
      roles: [{ key: 'L', name: '林青' }, { key: 'C', name: '程远' }], rows: [],
      scene_index: [{ sc: '1', scname: '旧车站寄存处' }], source_check: { '1': [{ quote: '门开了。', note: '动作' }] },
      assets: { 人物资产: [], 场景资产: [], 道具资产: [] },
    }
    task.error = '人物关系缺少原文登记'
    task.failedUnit = { unitId, payload, error: task.error }
    saveAnalysisTask(root, task)
    expect(await run({ action: 'status', taskId })).toMatchObject({ completed: 0, revision: task.revision })
    const submit = () => run({ action: 'submit', taskId, unitId, payload })
    const result = await submit()
    expect(result).toMatchObject({ completed: 1, total: 2, revision: task.revision + 1 })
    expect(await submit()).toEqual(result)
    expect(requireAnalysis(root, projectId, taskId).failedUnit).toBeUndefined()
  } finally {
    vi.unstubAllEnvs()
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('keeps a rejected segment for successive field repairs without exposing or advancing other segments', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-segment-repair-'))
  const projectId = 'segment-repair'
  const attachment = { attachmentId: 'script', attachmentUrl: 'oxlyc-local://asset/segment-repair/assets/imported/script.txt',
    title: '分场剧本', script: 'SC01 站台\n雨停了。\nSC02 车厢\n灯亮了。', assertActive() {} }
  const run = (args: Record<string, unknown>) => runProjectDramaAnalysis(root, projectId, args, true, attachment)
  try {
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
    fs.mkdirSync(path.join(root, '.oxlyc'))
    const { taskId } = await run({ action: 'start', mode: 'analysis', attachmentId: 'script', promptSkill: '' })
    const [first, second] = requireAnalysis(root, projectId, taskId).units
    const assets = { 人物资产: [], 场景资产: [], 道具资产: [] }
    const source_check = { '01': [{ quote: '雨停了。' }] }
    const bad = { scene_index: [{ sc: '01', scname: '站台' }], roles: [], assets, source_check: { '01': [{ quote: '不存在的摘句' }] } }
    const submit = (unitId: string, payload: unknown) => run({ action: 'submit', taskId, unitId, payload })
    const status = () => run({ action: 'status', taskId })
    const material = (path: string) => run({ action: 'material', taskId, path })
    await expect(submit(first.id, bad)).rejects.toMatchObject({
      message: expect.stringContaining('repairRevision'), performed: 'draft_saved', taskId, unitId: first.id,
    })
    const failed = await status()
    const draftPath = 'repair/' + first.id + '/draft.json'
    expect(failed).toMatchObject({ completed: 0, status: 'collecting', recovery: {
      revision: failed.revision, units: [{ unitId: first.id, draftPath }], reason: expect.stringContaining('摘句') } })
    expect(JSON.parse(String((await material(draftPath)).text))).toEqual(bad)
    expect((await material('repair/' + first.id + '/source.txt')).text).toBe(first.text)
    await expect(material('repair/' + second.id + '/draft.json')).rejects.toThrow('没有这份材料')
    await expect(submit(first.id, bad)).rejects.toMatchObject({
      message: expect.stringContaining('repairRevision'), performed: 'draft_retained', revision: failed.revision,
    })
    const patch = { repairRevision: failed.revision, fields: { source_check } }
    await expect(submit(first.id, { rows: [] })).rejects.toMatchObject({
      message: expect.stringContaining('保留上次'), performed: 'draft_retained', revision: failed.revision,
    })
    expect(JSON.parse(String((await material(draftPath)).text))).toEqual(bad)
    await expect(submit(second.id, patch)).rejects.toThrow('当前分段')
    await expect(submit(first.id, { ...patch, fields: JSON.parse('{"__proto__": {}}') })).rejects.toThrow('顶层字段')
    expect((await status()).revision).toBe(failed.revision)
    await expect(submit(first.id, patch)).rejects.toThrow('rows')
    const updated = await status()
    expect(Number(updated.revision)).toBe(Number(failed.revision) + 1)
    expect(JSON.parse(String((await material(draftPath)).text))).toEqual({ ...bad, source_check })
    await expect(submit(first.id, patch)).rejects.toThrow('版本已变化')
    const rowsPatch = { repairRevision: updated.revision, fields: { rows: [] } }
    const receipts = await Promise.all([submit(first.id, rowsPatch), submit(first.id, rowsPatch)])
    expect(receipts[1]).toEqual(receipts[0])
    expect(receipts[0]).toMatchObject({ completed: 1, revision: Number(updated.revision) + 1 })
    expect(receipts[0]).not.toHaveProperty('recovery')
    await expect(material(draftPath)).rejects.toThrow('没有这份材料')
    const nextDraft = { rows: [], roles: [], scene_index: [{ sc: '02', scname: '车厢' }],
      assets, source_check: { '02': [{ quote: '灯亮了。' }] } }
    await expect(submit(second.id, { ...nextDraft, assets: { ...assets, 道具资产: '' } })).rejects.toThrow('道具资产')
    const next = await run({ action: 'next', taskId })
    expect(next).toMatchObject({ completed: 1, recovery: { units: [{ unitId: second.id }] } })
    await expect(material(draftPath)).rejects.toThrow('没有这份材料')
    expect(await submit(second.id, { repairRevision: next.revision, fields: { assets } })).toMatchObject({ status: 'analysis', completed: 2 })
    expect(requireAnalysis(root, projectId, taskId).raw?.source_check).toEqual({ ...source_check, ...nextDraft.source_check })
  } finally {
    vi.unstubAllEnvs()
    fs.rmSync(root, { recursive: true, force: true })
  }
})
