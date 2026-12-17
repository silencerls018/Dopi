import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectAnalysisSummary } from '../../../../../electron/shared/drama/projectAnalysis'
import { writingPreviewBridge, type WritingPreviewSaved } from '../../../../../electron/shared/writingPreviewDelivery'
import type { LibraryDocument } from '../../../dramaAssets/librarySession'
import type { SkillBreakdownState } from '../../../dramaAssets/skillBreakdownTask'
import { importDramaMasterTable } from '../../../dramaAssets/model'
import { watchScriptDelivery } from './petScriptDeliveryMonitor'
import { libraryProgress, noDelivery, type ScriptDelivery } from './petScriptDelivery'

const taskId = 'e'.repeat(64)
const scope = { projectId: 'post-office', canvasId: '1-1' }
function manuscript(props: string[], written = 0, scenes: string[] = []) {
  return {
    meta: { title: '潮汐邮局' }, roles: [], rows: [],
    assets: {
      人物资产: [], 场景资产: scenes.map(scene => [scene, '1-1', '']),
      道具资产: props.map((name, index) => [name, '第 1 集', index < written ? '道具提示词' : '']),
    },
    scene_index: [{ sc: '1-1', scname: '邮局', props, scenes }],
  }
}
function checkpoint(completed: number, status: SkillBreakdownState['status'] = 'running', canvasId = scope.canvasId): SkillBreakdownState {
  const props = ['铜钥匙', '蓝信封', '怀表']
  return {
    engine: 'assistant', status, revision: completed + 1, startedAt: 1, progress: '', error: '',
    saved: {
      canvasId, skillId: 'test', rules: '', base: '', supplement: false,
      draft: {
        version: 1, workflow: 'per-asset', script: '邮局', combinedScript: '邮局', completed: 1,
        units: [{ id: '1', text: '邮局', label: '1-1', episode: '1' }], promptRules: '', skillSha256: '',
        conflicts: [], sourceCoverage: 'all', raw: manuscript(props, completed),
        assetWriting: { completed, total: props.length, currentName: props[completed] },
      },
    },
  }
}
function stream<T>(value: T) {
  const listeners = new Set<() => void>()
  return {
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    snapshot: () => value,
    write(next: T) { value = next; listeners.forEach(fn => fn()) },
    size: () => listeners.size,
  }
}
function setup(rewrite = false) {
  const job = stream({ ...checkpoint(0, 'idle'), saved: null } as SkillBreakdownState)
  const session = stream({ document: null as LibraryDocument | null, loading: false, error: '' })
  const task: ProjectAnalysisSummary = { taskId, completed: 0, total: 3, revision: 1, updatedAt: 10, scope: '全剧',
    status: 'collecting', mode: 'analysis', promptSource: '清单' }
  let raw = manuscript([])
  const analyses = vi.fn(async () => [{ ...task }])
  const analysis = vi.fn(async () => ({ ...task, script: '邮局', raw }))
  const readWritingPreview = vi.fn(async () => ({ revision: 1, value: null as unknown }))
  const save = vi.fn(async (_id: string, _scope: string, revision: number, _value: unknown) => revision + 1)
  const bridge = writingPreviewBridge(save)
  const updates: ScriptDelivery[] = []
  const listener = watchScriptDelivery({ ...scope, ...(rewrite ? { rewrite: 'assistant-1' } : { taskId }) },
    { api: { analyses, analysis, readWritingPreview, ...bridge }, job, session }, value => updates.push(value))
  return {
    ...listener, task, job, session, analyses, analysis, readWritingPreview, updates, save, bridge,
    latest: () => updates.at(-1) ?? noDelivery,
    submit(next: ReturnType<typeof manuscript>) { raw = next; task.revision++; task.completed++ },
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => { vi.useRealTimers() })
const flush = () => vi.advanceTimersByTimeAsync(0)

describe('script delivery reads the saved project, never the model narration', () => {
  it('follows accepted segments, keeps card order and reads back the final one only once', async () => {
    const s = setup()
    s.update({ busy: true, fresh: true })
    await flush()
    expect(s.latest()).toMatchObject({ phase: 'reading', completed: 0, taskId, mode: 'analysis', cards: [] })
    expect(s.analysis).not.toHaveBeenCalled()
    s.submit(manuscript(['铜钥匙', '蓝信封']))
    s.update({ busy: true, receipt: '1' })
    await flush()
    expect(s.latest().cards.map(c => c.name)).toEqual(['铜钥匙', '蓝信封'])
    expect(s.latest().initialIds).toEqual([])
    await vi.advanceTimersByTimeAsync(3000)
    expect(s.analysis).toHaveBeenCalledTimes(1)
    s.submit(manuscript(['铜钥匙', '蓝信封', '怀表'], 0, ['码头']))
    s.update({ busy: true, receipt: '2' })
    await flush()
    expect(s.latest().cards.map(c => c.name)).toEqual(['铜钥匙', '蓝信封', '码头', '怀表'])
    s.submit(manuscript(['铜钥匙', '蓝信封', '怀表'], 0, ['码头']))
    s.task.status = 'analysis'
    s.update({ busy: false, receipt: '3' })
    await flush()
    expect(s.latest()).toMatchObject({ phase: 'review', completed: 3, total: 3, active: false })
    expect(s.latest().cards).toHaveLength(4)
    expect(s.analysis).toHaveBeenCalledTimes(3)
    expect(vi.getTimerCount()).toBe(0)
    const doc = { appliedAnalysisTasks: [taskId] } as LibraryDocument
    s.session.write({ ...s.session.snapshot(), document: doc })
    expect(s.latest().phase).toBe('published')
    s.dispose()
    expect(s.session.size() + s.job.size()).toBe(0)
  })

  it('does not replay an existing task, but includes its first card for a fresh task', async () => {
    for (const fresh of [false, true]) {
      const s = setup()
      s.submit(manuscript(['铜钥匙']))
      s.update({ fresh, busy: true })
      await flush()
      expect(s.latest().initialIds).toEqual(fresh ? [] : [s.latest().cards[0].id])
      s.task.error = '下一段未通过校验'
      s.update({ busy: false })
      await flush()
      expect(s.latest().phase).toBe('error')
      expect(s.latest().cards).toHaveLength(1)
      s.dispose()
    }
  })

  it('stops reading when another attempt supersedes the active task and never follows that other ID', async () => {
    const s = setup()
    s.submit(manuscript(['铜钥匙']))
    s.update({ busy: true, fresh: true })
    await flush()
    expect(s.latest().active).toBe(true)
    s.task.supersededByTaskId = 'a'.repeat(64)
    await vi.advanceTimersByTimeAsync(3000)
    expect(s.latest()).toMatchObject({ taskId, active: false, phase: 'idle', cards: [] })
    expect(vi.getTimerCount()).toBe(0)
    expect(s.analysis).toHaveBeenCalledTimes(1)
    s.dispose()
  })

  it('re-reads a saved correction at the same count, but skips status-only and failed changes', async () => {
    const s = setup()
    s.submit(manuscript(['铜钥匙']))
    s.update({ busy: true, fresh: true })
    await flush()
    s.update({ busy: true, receipt: 'status' })
    await flush()
    s.task.error = '修订未通过校验'
    s.task.revision++
    s.update({ busy: true, receipt: 'failed' })
    await flush()
    expect(s.analysis).toHaveBeenCalledTimes(1)
    s.task.error = undefined
    s.task.revision++
    s.update({ busy: false, receipt: 'fixed' })
    await flush()
    expect(s.analysis).toHaveBeenCalledTimes(2)
    expect(s.latest().cards.map(c => c.name)).toEqual(['铜钥匙'])
    s.dispose()
  })

  it('coalesces overlapping receipts and drops a late reply after switching project', async () => {
    const s = setup()
    let release!: (rows: ProjectAnalysisSummary[]) => void
    s.analyses.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    s.update({ fresh: true, busy: true })
    s.update({ fresh: true, busy: true, receipt: 'a' })
    s.update({ busy: false, receipt: 'b' })
    expect(s.analyses).toHaveBeenCalledTimes(1)
    release([{ ...s.task }])
    s.submit(manuscript(['铜钥匙']))
    s.task.status = 'ready'
    await flush()
    expect(s.analyses).toHaveBeenCalledTimes(2)
    expect(s.latest().phase).toBe('review')
    expect(s.latest().cards).toHaveLength(1)
    const before = s.updates.length
    s.update({ busy: true, receipt: 'c' })
    s.dispose()
    await flush()
    expect(s.updates).toHaveLength(before)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('handles a multi-card writing receipt without throwing the existing candidate again', async () => {
    const s = setup(true)
    const library = importDramaMasterTable(manuscript(['铜钥匙', '蓝信封', '怀表']), undefined, true)
    const preview = (n: number) => ({ revision: n, value: {
      wanted: library.assets.map(a => a.id), changed: library.assets.slice(0, n).map(asset => ({ asset, prompt: '新词' })),
    } })
    s.readWritingPreview.mockResolvedValueOnce(preview(1)).mockResolvedValue(preview(3))
    s.update({ busy: true, fresh: true })
    await flush()
    expect(s.latest().cards).toEqual([])
    s.update({ busy: true, fresh: true, receipt: 'submit' })
    await flush()
    expect(s.latest().cards.map(c => c.name)).toEqual(['蓝信封', '怀表'])
    expect(s.latest().initialIds).toEqual([])
    expect(s.latest()).toMatchObject({ source: 'rewrite', unit: 'asset', completed: 2, total: 2, phase: 'review' })
    expect(s.analyses).not.toHaveBeenCalled()
    s.dispose()
  })

  it('throws only accepted prompts from the bound canvas and never mistakes currentName for the saved card', () => {
    const progress = libraryProgress(scope.projectId, scope.canvasId)
    expect(progress(checkpoint(0, 'running', '2-1'))).toBe(noDelivery)
    const one = progress(checkpoint(1))
    expect(one.cards.map(c => c.name)).toEqual(['铜钥匙'])
    expect(one.initialIds).toEqual([one.cards[0].id])
    const two = progress(checkpoint(2))
    expect(two.cards.map(c => c.name)).toEqual(['铜钥匙', '蓝信封'])
    expect(two.initialIds).toEqual(one.initialIds)
    expect(progress(checkpoint(2, 'paused'))).toMatchObject({ completed: 2, active: false })
    const end = checkpoint(3, 'preview')
    expect(progress(end, end.revision - 1).phase).toBe('review')
    expect(progress(end, end.revision).phase).toBe('published')
  })
})

describe('writing panel delivery', () => {
  const { assets } = importDramaMasterTable(manuscript(['铜钥匙', '蓝信封', '怀表']), undefined, true)
  const snapshot = (n: number, accepted: string[] = []) => ({
    started: true, accepted, wanted: assets.map(item => item.id),
    changed: assets.slice(0, n).map(asset => ({ asset, prompt: '不要外发这段提示词' })),
  })

  it.each(['library', taskId])('delivers saved additions only for %s, never replaying prior prompts or approvals', async target => {
    const s = setup()
    const save = (revision: number, n: number, accepted?: string[]) =>
      s.bridge.saveWritingPreview(scope.projectId, target, revision, snapshot(n, accepted))
    await save(10, 1)
    await save(11, 1)
    await save(12, 1, [assets[0].id])
    expect(s.updates).toEqual([])
    s.save.mockRejectedValueOnce(new Error('预览版本冲突'))
    await expect(save(13, 3)).rejects.toThrow('预览版本冲突')
    expect(s.updates).toEqual([])
    await save(13, 2)
    expect(s.latest()).toMatchObject({ source: 'rewrite', active: false, phase: 'review', completed: 1, total: 2,
      previewTaskId: target === taskId ? taskId : undefined })
    await save(14, 3)
    await save(15, 3, [])
    expect(s.latest().cards.map(card => card.name)).toEqual(['蓝信封', '怀表'])
    expect(s.updates).toHaveLength(2)
    expect(s.readWritingPreview).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
    await s.bridge.saveWritingPreview(scope.projectId, target, 16, null)
    expect(s.latest()).toBe(noDelivery)
    s.dispose()
  })

  it('keeps previews local, sends no prompt text and ignores a late completion after changing canvas', async () => {
    let release!: (revision: number) => void
    const s = setup()
    const receive = vi.fn((_event: WritingPreviewSaved) => {})
    const off = s.bridge.onWritingPreviewSaved(scope.projectId, receive)
    const save = (revision: number, n: number) => s.bridge.saveWritingPreview(scope.projectId, 'library', revision, snapshot(n))
    await s.bridge.saveWritingPreview('other', 'library', 0, snapshot(0))
    expect(receive).not.toHaveBeenCalled()
    await save(0, 1)
    expect(JSON.stringify(receive.mock.calls)).not.toContain('不要外发')
    await save(1, 2)
    await save(2, 3)
    expect(s.updates).toEqual([])
    s.save.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    const pending = save(3, 3)
    off()
    const other = vi.fn()
    const stop = s.bridge.onWritingPreviewSaved(scope.projectId, other)
    release(4)
    expect(await pending).toBe(4)
    expect(receive).toHaveBeenCalledTimes(3)
    expect(other).not.toHaveBeenCalled()
    stop()
    s.dispose()
  })

  it('does not replay a completed chat tray after dismissing a newer preview', async () => {
    const s = setup()
    s.submit(manuscript(['铜钥匙']))
    s.task.status = 'analysis'
    s.update({ fresh: true, busy: false })
    await flush()
    expect(s.latest().source).toBe('chat')
    for (const [i, review] of [snapshot(0), snapshot(0), snapshot(1), null].entries()) {
      await s.bridge.saveWritingPreview(scope.projectId, taskId, i, review)
    }
    expect(s.updates.map(item => item.source)).toEqual(['chat', 'rewrite', 'none'])
    s.dispose()
  })
})
