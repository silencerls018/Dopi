import { describe, expect, it, vi } from 'vitest'
import { canSubmitDramaGenerationReview, getDramaGenerationPreviews, previewForTarget, type DramaGenerationPreviewContext, type DramaGenerationReview } from './generationPreviewSession'
import { pendingImageWritings, removePendingImageWriting } from './generationPreviewStore'
import { describePreviewTarget, generationSelectionOnly, withinPreviewSelection } from './generationPreviewTarget'
import type { DramaAsset } from './model'
import type { LibraryDocument, LibrarySession } from './librarySession'

const context: DramaGenerationPreviewContext = {
  initialIds: ['lead', 'coat'], ids: ['coat'], force: true, pause: true, writesPrompts: true,
  selection: 'costume-skill', writer: { kind: 'hermes' },
  target: { modelKey: 'image', label: '图片模型', parameters: { ratio: '9:16' } },
}
const review: DramaGenerationReview = {
  document: { version: 1, library: { version: 1, title: '冬日', assets: [], scenes: [] }, layout: {}, generation: {} },
  writing: new Map([['coat', { prompt: '换成一件蓝色外套', profile: { mode: 'asset', source: '资产提示词', fingerprint: '' } }]]),
  writer: 'Hermes', target: context.target,
}

function getDramaGenerationPreview(key: string) {
  return getDramaGenerationPreviews(key).forTarget(context)
}

function storedPreview(key: string, target = context) {
  let disk = structuredClone(review.document)
  const persist = async (change: (doc: LibraryDocument) => LibraryDocument) => { disk = structuredClone(change(disk)) }
  const update = vi.fn(persist)
  const library = { snapshot: () => ({ document: disk }), update } as unknown as LibrarySession
  const project = getDramaGenerationPreviews(key)
  project.attach(library)
  return { project, library, session: project.forTarget(target), persist, update, read: () => disk }
}

describe('project-owned generation previews', () => {
  it('从全剧清单取消上游底图后按勾选范围限制，恢复全选或单项操作保持原规则', () => {
    const project = { ...context, projectMissing: true, force: false }
    expect(generationSelectionOnly(project)).toBe(true)
    expect(withinPreviewSelection(project, ['lead', 'coat'])).toBe(false)
    expect(describePreviewTarget(project, [], {})).toContain('仅补所选缺图')
    const full = { ...project, ids: [...project.initialIds].reverse() }
    expect(generationSelectionOnly(full)).toBe(false)
    expect(describePreviewTarget(full, [], {})).toBe('全剧缺失素材')
    expect(generationSelectionOnly({ ...context, initialIds: ['coat'] })).toBe(false)
    expect(generationSelectionOnly(context)).toBe(false)
  })

  it('总览勾选范围与旧的自动扩展预览分开保存，重开时只恢复核对过的子集', async () => {
    const selected = { ...context, force: false, selectionOnly: true }
    const legacy = { ...context, force: false }
    const { session, project, read, library } = storedPreview('strict-selection', selected)
    expect(session.start({ ...selected, ids: ['other'] }, async () => review)).toBe(false)
    expect(session.start(selected, async () => review)).toBe(true)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    expect(previewForTarget(session.snapshot(), legacy).status).toBe('idle')
    const old = project.forTarget(legacy)
    expect(old.start(legacy, async () => review)).toBe(true)
    await vi.waitFor(() => expect(old.snapshot().status).toBe('ready'))
    expect(pendingImageWritings(read())).toHaveLength(2)
    const reopened = getDramaGenerationPreviews('strict-selection-reopened')
    reopened.attach(library)
    await vi.waitFor(() => expect(reopened.forTarget(selected).snapshot().status).toBe('ready'))
    expect(reopened.forTarget(selected)).not.toBe(reopened.forTarget(legacy))
    expect(reopened.forTarget(selected).snapshot().context?.ids).toEqual(['coat'])
    expect(reopened.forTarget(selected).snapshot().context?.selectionOnly).toBe(true)
  })

  it('写词结果超出最终勾选范围时不能成为可确认的图片预览', async () => {
    const selected = { ...context, selectionOnly: true, ids: ['lead'] }
    const { session, read } = storedPreview('strict-write-overflow', selected)
    session.start(selected, async () => review)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('failed'))
    expect(session.snapshot().error).toContain('资产范围')
    expect(read().pendingImageWriting?.ready).toBeUndefined()
  })

  it('labels same-asset reviews using gallery names without revealing internal file keys', () => {
    const assets = [{ id: 'coat', name: '林岚' }, { id: 'other', name: '林岚-1' }] as DramaAsset[]
    const images = ['final', 'second', 'first'].map(mediaKey => ({ mediaKey, projectId: 'p', name: '', url: 'app://image/' + mediaKey }))
    const generation: LibraryDocument['generation'] = { coat: { status: 'ready', selected: images[0], history: images,
      editedPrompts: { first: { prompt: '改过的词' } } } }
    const label = (mediaKey: string, prompt = '旧词') => describePreviewTarget({
      ...context, versionPrompt: { assetId: 'coat', mediaKey, prompt },
    }, assets, generation)
    expect(label('final')).toBe('林岚 · 定稿图 · 图片原词')
    expect(label('first', '改过的词')).toBe('林岚 · 候选图 2 · 已改用词')
    expect(label('second')).toBe('林岚 · 候选图 3 · 图片原词')
    expect(label('removed')).toBe('林岚 · 原图已变更')
    expect(describePreviewTarget({ ...context, versionPrompt: { assetId: 'coat', prompt: '', stateLabel: '雨后' } }, assets, generation)).toBe('林岚 · 雨后')
  })

  it('只恢复当前资产自己的预览，切换角色无需放弃已有的修改', async () => {
    const current = { ...context, initialIds: ['coat'] }
    const { session, read } = storedPreview('other-asset', current)
    const other = { ...current, initialIds: ['titan'] }
    session.start(current, async () => review)
    expect(previewForTarget(session.snapshot(), other).status).toBe('idle')
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    session.editWriting('coat', { prompt: '上次确认前的修改' })
    session.flushEdits()
    const ready = session.snapshot()
    expect(previewForTarget(ready, current)).toBe(ready)
    expect(previewForTarget(ready, other).review).toBeUndefined()
    expect(previewForTarget(ready, undefined).status).toBe('idle')
    expect(read().pendingImageWriting?.ready?.edits?.coat.prompt).toBe('上次确认前的修改')
  })

  it('相同文字也不能跨图片、状态或批次恢复，拒绝与目标矛盾的旧选择', () => {
    const photo = { assetId: 'coat', mediaKey: 'photo-a', prompt: '蓝色外套' }
    const current = { ...context, initialIds: ['coat'], versionPrompt: photo }
    const state = { status: 'failed', context: current, error: '中断', progress: '' } as const
    expect(previewForTarget(state, current)).toBe(state)
    for (const change of [
      { versionPrompt: { ...photo, mediaKey: 'photo-b' } }, { versionPrompt: undefined },
      { versionPrompt: { assetId: 'coat', stateLabel: '雨后', prompt: photo.prompt } },
      { retryOnly: true }, { force: false }, { projectMissing: true }, { imagePromptLanguage: 'zh' as const },
    ]) expect(previewForTarget(state, { ...current, ...change }).status).toBe('idle')
    expect(previewForTarget({ ...state, context: { ...current, ids: ['lead'] } }, current).status).toBe('idle')
    const batch = { ...state, context }
    expect(previewForTarget(batch, { ...context, initialIds: [...context.initialIds].reverse() })).toBe(batch)
  })

  it('keeps a ready review and its hand edits editable after a failed discard, then clears the saved copy on retry', async () => {
    const { session, update, read } = storedPreview('discard-write-failure')
    session.start(context, async () => review)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    session.editWriting('coat', { prompt: '蓝色羊毛外套' })
    session.flushEdits()
    const original = session.snapshot()
    const id = session.checkpointId()
    update.mockRejectedValueOnce(new Error('磁盘写入失败'))
    session.clear()
    await vi.waitFor(() => expect(session.snapshot()).toBe(original))
    expect(session.checkpointId()).toBe(id)
    expect(read().pendingImageWriting?.ready?.edits?.coat.prompt).toBe('蓝色羊毛外套')
    session.editWriting('coat', { prompt: '短款蓝色外套' })
    session.flushEdits()
    expect(read().pendingImageWriting?.ready?.edits?.coat.prompt).toBe('短款蓝色外套')
    session.clear()
    expect(session.snapshot().status).toBe('idle')
    expect(session.checkpointId()).toBeUndefined()
    expect(read().pendingImageWriting).toBeUndefined()
  })

  it('never discards a running preview or a different checkpoint written from another window', async () => {
    const { session, persist, read } = storedPreview('discard-identity')
    let reject!: (error: Error) => void
    session.start(context, () => new Promise((_, fail) => { reject = fail }))
    session.clear()
    expect(session.snapshot().status).toBe('running')
    await vi.waitFor(() => expect(reject).toBeTypeOf('function'))
    reject(new Error('写词失败'))
    await vi.waitFor(() => expect(session.snapshot().status).toBe('failed'))
    const saved = read().pendingImageWriting!
    await persist(doc => ({ ...doc, pendingImageWriting: { ...saved, id: 'another-window' } }))
    session.clear()
    expect(read().pendingImageWriting?.id).toBe('another-window')
    expect(session.snapshot().status).toBe('idle')
  })

  it.each(['queued', 'saving'])('never clears a replacement while the old discard is %s', async phase => {
    const { project, library, session, update, persist, read } = storedPreview('discard-race-' + phase)
    session.start(context, async () => { throw new Error('not ready') })
    await vi.waitFor(() => expect(session.snapshot().status).toBe('failed'))
    let resume!: () => void
    const gate = new Promise<void>(resolve => { resume = resolve })
    update.mockImplementationOnce(async change => {
      if (phase === 'queued') await gate
      await persist(change)
      if (phase === 'saving') await gate
    })
    session.clear()
    const replacement = { id: 'replacement', context }
    await persist(doc => ({ ...doc, pendingImageWriting: replacement }))
    project.attach(library)
    const latest = project.forTarget(context)
    expect(latest.checkpointId()).toBe(replacement.id)
    resume()
    await update.mock.results.at(-1)?.value
    expect(read().pendingImageWriting).toEqual(replacement)
    expect(latest.checkpointId()).toBe(replacement.id)
  })

  it('重启后能打开已核对的那批提示词，包括手动改写，并等待用户确认生图', async () => {
    let disk: LibraryDocument = structuredClone(review.document)
    const library = {
      snapshot: () => ({ document: disk }),
      update: async (change: (doc: LibraryDocument) => LibraryDocument) => { disk = structuredClone(change(disk)) },
    } as LibrarySession
    getDramaGenerationPreviews('before-restart').attach(library)
    const first = getDramaGenerationPreview('before-restart')
    first.start(context, async () => {
      expect(disk.pendingImageWriting?.context.ids).toEqual(context.ids)
      return review
    })
    await vi.waitFor(() => expect(first.snapshot().status).toBe('ready'))
    first.editWriting('coat', { prompt: '红色外套' })
    first.flushEdits()
    // An unrelated image may have finished while the preview was closed.
    disk.generation.prop = { status: 'ready', history: [] }
    getDramaGenerationPreviews('after-restart').attach(library)
    const reopened = getDramaGenerationPreview('after-restart')
    await vi.waitFor(() => expect(reopened.snapshot().status).toBe('ready'))
    expect(reopened.snapshot().review?.writing.get('coat')?.prompt).toBe('红色外套')
    expect(reopened.checkpointId()).toBe(disk.pendingImageWriting?.id)
    reopened.clear()
    expect(disk.pendingImageWriting).toBeUndefined()
  })
  it('unrelated completions keep a review usable, but changed prompts and source images invalidate it', () => {
    const lead: DramaAsset = { id: 'lead', name: '主角', canonicalName: '主角', category: 'character', prompt: '主角正面',
      sourcePrompt: '', sourceName: '主角', subject: '主角', subjectId: 'lead', variant: '', scope: '', isLead: true,
      usages: [], dependencies: [], states: [], archived: false }
    const coat: DramaAsset = { ...lead, id: 'coat', isLead: false, prompt: '蓝色外套',
      dependencies: [{ sourceId: 'lead', sourceName: '主角', editPrompt: '换装' }] }
    const selected = { mediaKey: 'portrait', url: 'oxlyc-local://media/portrait', name: '底图', projectId: 'p' }
    const document: DramaGenerationReview['document'] = { ...review.document,
      library: { ...review.document.library, assets: [lead, coat] },
      generation: { lead: { status: 'ready', history: [selected], selected } } }
    const snapshot = { ...review, document }
    const updated = { ...document, generation: { ...document.generation, prop: { status: 'review' as const, history: [] } } }
    expect(canSubmitDramaGenerationReview(snapshot, updated)).toBe(true)
    expect(canSubmitDramaGenerationReview(snapshot, { ...updated, imagePromptLanguage: 'en' })).toBe(true)
    expect(canSubmitDramaGenerationReview(snapshot, { ...updated, imagePromptLanguage: 'zh' })).toBe(false)
    expect(canSubmitDramaGenerationReview(snapshot, { ...updated, library: { ...updated.library,
      visualProfile: { fields: { genre: { value: '电影', source: 'manual' } } } } })).toBe(false)
    const manifest = { ...snapshot, projectPlan: { waves: [['coat']], pausedIds: [], blocked: [] } }
    expect(canSubmitDramaGenerationReview(manifest, updated, [])).toBe(false)
    expect(canSubmitDramaGenerationReview(manifest, updated)).toBe(true)
    expect(canSubmitDramaGenerationReview(manifest, { ...updated, library: { ...document.library,
      assets: [lead, coat, { ...coat, id: 'another-look' }] } })).toBe(false)
    expect(canSubmitDramaGenerationReview(snapshot, { ...updated, library: { ...document.library,
      assets: [lead, { ...coat, prompt: '红色外套' }] } })).toBe(false)
    const replacement = { ...selected, mediaKey: 'portrait-2', url: 'oxlyc-local://media/portrait-2' }
    expect(canSubmitDramaGenerationReview(snapshot, { ...updated, generation: { ...updated.generation,
      lead: { status: 'ready', history: [replacement, selected], selected: replacement } } })).toBe(false)
    const withUpload = { ...snapshot, referenceOverrides: { coat: { sourceId: null, sourceName: '上传', image: selected } } }
    expect(canSubmitDramaGenerationReview(withUpload, { ...updated, generation: { ...updated.generation,
      lead: { status: 'ready', history: [replacement, selected], selected: replacement } } })).toBe(true)
    const withProjectPortrait = { ...snapshot, referenceOverrides: { coat: { sourceId: 'lead', sourceName: '主角', image: selected } } }
    expect(canSubmitDramaGenerationReview(withProjectPortrait, updated, [])).toBe(false)
    const withOutfit = { ...withUpload, outfitReferences: { coat: { sourceId: 'lead', sourceName: '服装', image: selected } } }
    expect(canSubmitDramaGenerationReview(withOutfit, updated, [])).toBe(false)
    expect(canSubmitDramaGenerationReview(withOutfit, { ...updated, generation: { ...updated.generation,
      lead: { status: 'ready', history: [replacement], selected: replacement } } })).toBe(false)
    expect(canSubmitDramaGenerationReview(withProjectPortrait, { ...updated, generation: { ...updated.generation,
      lead: { status: 'ready', history: [replacement], selected: replacement } } })).toBe(false)
  })

  it('continues without a mounted panel and returns the same scope and review on reopen', async () => {
    const session = getDramaGenerationPreview('background')
    const listener = vi.fn()
    const unsubscribe = session.subscribe(listener)
    let finish!: (value: DramaGenerationReview) => void
    let progress!: (value: string) => void
    let signal!: AbortSignal
    const write = vi.fn((activeSignal: AbortSignal, status: typeof progress) => {
      signal = activeSignal
      progress = status
      return new Promise<DramaGenerationReview>(resolve => { finish = resolve })
    })
    expect(session.start(context, write)).toBe(true)
    expect(session.snapshot().progress).toBe('正在读取写词 Skill…')
    unsubscribe()
    progress('正在写第 1 项')
    expect(session.snapshot().progress).toBe('正在写第 1 项')
    expect(session.start(context, write)).toBe(false)
    session.clear()
    expect(signal.aborted).toBe(false)
    finish(review)
    await Promise.resolve()

    const reopened = getDramaGenerationPreview('background')
    expect(reopened.snapshot()).toMatchObject({ status: 'ready', context, review })
    expect(reopened.snapshot().review?.document).toBe(review.document)
    expect(reopened.start(context, write)).toBe(false)
    expect(getDramaGenerationPreview('another-project').snapshot().status).toBe('idle')
    expect(listener).toHaveBeenCalledTimes(1)
    expect(write).toHaveBeenCalledTimes(1)
    reopened.clear()
    expect(session.snapshot().status).toBe('idle')
  })

  it('edits only the confirmed asset, keeps the Skill result immutable and restores its cache identity', async () => {
    const session = getDramaGenerationPreview('edit-batch-text')
    const original = { prompt: '蓝色外套', negativePrompt: '反光', inputHash: 'skill-input', promptSkillId: 'costume',
      profile: { mode: 'external' as const, source: '造型', fingerprint: 'file-version' } }
    const writing = new Map([['coat', original], ['lead', original]])
    session.start(context, async () => ({ ...review, writing, document: { ...review.document,
      generation: { lead: { status: 'running', runId: 'existing-task', history: [] } } } }))
    await Promise.resolve()
    session.editWriting('coat', { prompt: '  白色外套\n\n保持构图。\n' })
    session.editWriting('lead', { prompt: '不能改的已提交任务' })
    const edited = getDramaGenerationPreview('edit-batch-text').snapshot().review?.writing
    expect(edited?.get('coat')).toEqual({ prompt: '  白色外套\n\n保持构图。\n', verbatimPromptFields: true,
      profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' }, editedFrom: original.profile, promptSkillId: 'costume' })
    expect(edited?.get('lead')).toBe(original)
    expect(writing.get('coat')?.prompt).toBe('蓝色外套')
    session.editWriting('coat')
    expect(session.snapshot().review?.writing.get('coat')).toBe(original)
    session.clear()
  })

  it('keeps the selected language and never revives omitted text after a second edit', async () => {
    const session = getDramaGenerationPreview('edit-saved-prompt-again')
    const source = { mode: 'external' as const, source: '造型', fingerprint: 'file-version' }
    const original = { prompt: 'A street sign', negativePrompt: 'watermark', verbatimPromptFields: true as const, promptLanguage: 'en' as const,
      profile: { mode: 'asset' as const, source: '本次手动编辑', fingerprint: '' }, editedFrom: source }
    session.start(context, async () => ({ ...review, writing: new Map([['coat', original]]) }))
    await Promise.resolve()
    session.editWriting('coat', { prompt: 'A street sign reading “English:”' })
    expect(session.snapshot().review?.writing.get('coat')).toEqual({ ...original, prompt: 'A street sign reading “English:”', negativePrompt: undefined })
    session.editWriting('coat', { prompt: 'A street sign\n\nNegative prompt: watermark' })
    expect(session.snapshot().review?.writing.get('coat')).toBe(original)
    session.clear()
  })

  it.each(['late success', 'late error'])('ignores %s and stale progress after cancel and retry', async outcome => {
    const session = getDramaGenerationPreview(outcome)
    let signal!: AbortSignal
    let report!: (progress: string) => void
    let settle!: () => void
    session.start(context, (activeSignal, onStatus) => {
      signal = activeSignal
      report = onStatus
      return new Promise((resolve, reject) => {
        settle = () => outcome === 'late success' ? resolve(review) : reject(new Error('旧写词请求失败'))
      })
    })
    session.cancel()
    expect(signal.aborted).toBe(true)
    expect(session.snapshot().status).toBe('idle')
    const retry = { ...context, ids: ['lead'], writesPrompts: false }
    const newReview = { ...review, writer: '新写词结果' }
    session.start(retry, async () => newReview)
    report('旧进度')
    expect(session.snapshot().progress).toBe('正在整理提示词…')
    settle()
    await Promise.resolve()
    expect(session.snapshot()).toMatchObject({ status: 'ready', context: retry, review: newReview })
  })

  it('retains errors until cleared or retried', async () => {
    const session = getDramaGenerationPreview('error')
    session.start(context, async () => { throw new Error('无法读取规则') })
    await Promise.resolve()
    expect(session.snapshot()).toMatchObject({ status: 'failed', context, error: '无法读取规则' })
    session.clear()
    expect(session.snapshot().status).toBe('idle')
    expect(session.start(context, async () => review)).toBe(true)
    await Promise.resolve()
    expect(session.snapshot().status).toBe('ready')
  })

  it('keeps separate language drafts through a restart and refuses submission to the wrong language', async () => {
    const { project, library, session, persist, read } = storedPreview('change-language')
    session.start(context, async () => review)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    session.editWriting('coat', { prompt: 'Blue coat' })
    session.flushEdits()
    await persist(doc => ({ ...doc, imagePromptLanguage: 'zh' }))
    const zh = { ...context, imagePromptLanguage: 'zh' as const }
    const chinese = project.forTarget(zh)
    expect(chinese.snapshot().status).toBe('idle')
    chinese.start(zh, async () => ({ ...review, document: read() }))
    await vi.waitFor(() => expect(chinese.snapshot().status).toBe('ready'))
    chinese.editWriting('coat', { prompt: '深蓝色外套' })
    chinese.flushEdits()
    const reopened = getDramaGenerationPreviews('restore-both-languages')
    reopened.attach(library)
    await vi.waitFor(() => expect(reopened.snapshot().map(s => s.status)).toEqual(['ready', 'ready']))
    const en = reopened.forTarget(context).snapshot().review!
    expect(en.writing.get('coat')?.prompt).toBe('Blue coat')
    expect(en.stale).toBeFalsy()
    expect(canSubmitDramaGenerationReview(en, read())).toBe(false)
    expect(reopened.forTarget(zh).snapshot().review?.writing.get('coat')?.prompt).toBe('深蓝色外套')
  })

  it('simultaneously writes independent targets; editing, deleting and cancelling do not evict neighbors', async () => {
    const { project, session, library, read } = storedPreview('parallel')
    const a = { ...context, ids: ['coat'], initialIds: ['coat'], versionPrompt: { assetId: 'coat', mediaKey: 'a', prompt: 'A' } }
    const b = { ...a, versionPrompt: { ...a.versionPrompt, mediaKey: 'b' } }
    const c = { ...context, ids: ['scarf'], initialIds: ['scarf'] }
    const first = project.forTarget(a), second = project.forTarget(b), third = project.forTarget(c)
    expect(project.snapshot()).toHaveLength(0)
    let finish!: (value: DramaGenerationReview) => void
    expect(session.start(context, () => new Promise(resolve => { finish = resolve }))).toBe(true)
    expect(first.start(a, async () => review)).toBe(true)
    expect(second.start(b, async () => review)).toBe(true)
    const cancelled = vi.fn()
    expect(third.start(c, signal => new Promise((_, reject) => {
      signal.addEventListener('abort', () => { cancelled(); reject(new Error('cancelled')) })
    }))).toBe(true)
    await vi.waitFor(() => expect([first.snapshot().status, second.snapshot().status]).toEqual(['ready', 'ready']))
    expect(project.forTarget({ ...a, initialIds: ['coat'] })).toBe(first)
    expect(() => project.prepareRemoval(read(), read(), ['scarf'])).toThrow('等待')
    first.editWriting('coat', { prompt: '版本一的改词' })
    first.flushEdits()
    second.editWriting('coat', { prompt: '版本二的改词' })
    second.flushEdits()
    third.cancel()
    expect(cancelled).toHaveBeenCalledOnce()
    finish(review)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    expect(project.snapshot()).toHaveLength(3)
    expect(pendingImageWritings(read()).map(v => v.ready?.edits?.coat.prompt)).toEqual([undefined, '版本一的改词', '版本二的改词'])
    const reopened = getDramaGenerationPreviews('parallel-after-restart')
    reopened.attach(library)
    await vi.waitFor(() => expect(reopened.snapshot().map(v => v.status)).toEqual(['ready', 'ready', 'ready']))
    reopened.forTarget(context).clear()
    expect(read().pendingImageWriting?.id).toBe(first.checkpointId())
    expect(reopened.forTarget(b).snapshot().review?.writing.get('coat')?.prompt).toBe('版本二的改词')
    const next = removePendingImageWriting(read(), second.checkpointId()!)
    const done = reopened.prepareRemoval(read(), next, ['removed-reference'])
    expect(reopened.snapshot()).toHaveLength(2)
    done()
    expect(reopened.snapshot()).toHaveLength(1)
    expect(read().additionalImageWritings).toBeUndefined()
    expect(reopened.forTarget(a).snapshot().review?.writing.get('coat')?.prompt).toBe('版本一的改词')
  })

  it('recovers hand edits visibly when the source changed, but blocks reuse of the stale review', async () => {
    const { session, library, persist, read } = storedPreview('changed-source')
    session.start(context, async () => review)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    session.editWriting('coat', { prompt: '手动保留的蓝色外套' })
    session.flushEdits()
    await persist(doc => ({ ...doc, generation: { coat: { status: 'review', history: [] } } }))
    const reopened = getDramaGenerationPreviews('changed-source-restart')
    reopened.attach(library)
    const saved = reopened.forTarget(context)
    await vi.waitFor(() => expect(saved.snapshot().review?.stale).toBe(true))
    const stale = saved.snapshot().review!
    expect(stale.writing.get('coat')?.prompt).toBe('手动保留的蓝色外套')
    expect(canSubmitDramaGenerationReview(stale, read())).toBe(false)
  })
})
