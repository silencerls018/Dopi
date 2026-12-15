import { describe, expect, it, vi } from 'vitest'
import { canSubmitDramaGenerationReview, getDramaGenerationPreview, type DramaGenerationPreviewContext, type DramaGenerationReview } from './generationPreviewSession'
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

function storedPreview(key: string) {
  let disk = structuredClone(review.document)
  const persist = async (change: (doc: LibraryDocument) => LibraryDocument) => { disk = structuredClone(change(disk)) }
  const update = vi.fn(persist)
  const library = { snapshot: () => ({ document: disk }), update } as unknown as LibrarySession
  const session = getDramaGenerationPreview(key)
  session.attach(library)
  return { session, persist, update, read: () => disk }
}

describe('project-owned generation previews', () => {
  it('keeps a ready review and its hand edits editable after a failed switch, then clears the saved copy on retry', async () => {
    const { session, update, read } = storedPreview('discard-write-failure')
    session.start(context, async () => review)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    session.editWriting('coat', { prompt: '蓝色羊毛外套' })
    session.flushEdits()
    const original = session.snapshot()
    const id = session.checkpointId()
    update.mockRejectedValueOnce(new Error('磁盘写入失败'))
    await expect(session.discardForSwitch(context)).rejects.toThrow('磁盘写入失败')
    expect(session.snapshot()).toBe(original)
    expect(session.checkpointId()).toBe(id)
    expect(read().pendingImageWriting?.ready?.edits?.coat.prompt).toBe('蓝色羊毛外套')
    session.editWriting('coat', { prompt: '短款蓝色外套' })
    session.flushEdits()
    expect(read().pendingImageWriting?.ready?.edits?.coat.prompt).toBe('短款蓝色外套')
    await session.discardForSwitch(context)
    expect(session.snapshot().status).toBe('idle')
    expect(session.checkpointId()).toBeUndefined()
    expect(read().pendingImageWriting).toBeUndefined()
  })

  it('requires the same inactive preview and the matching saved checkpoint', async () => {
    const { session, persist, read } = storedPreview('discard-identity')
    let reject!: (error: Error) => void
    session.start(context, () => new Promise((_, fail) => { reject = fail }))
    await expect(session.discardForSwitch(context)).rejects.toThrow('预览已变更')
    reject(new Error('写词失败'))
    await vi.waitFor(() => expect(session.snapshot().status).toBe('failed'))
    await expect(session.discardForSwitch({ ...context })).rejects.toThrow('预览已变更')
    const saved = read().pendingImageWriting!
    await persist(doc => ({ ...doc, pendingImageWriting: { ...saved, id: 'another-window' } }))
    await expect(session.discardForSwitch(context)).rejects.toThrow('已保存的预览已变更')
    expect(read().pendingImageWriting?.id).toBe('another-window')
    await persist(doc => ({ ...doc, pendingImageWriting: saved }))
    await session.discardForSwitch(context)
    expect(session.snapshot().status).toBe('idle')
    expect(read().pendingImageWriting).toBeUndefined()
  })

  it.each(['queued', 'saving'])('never clears a replacement while the old discard is %s', async phase => {
    const { session, update, persist, read } = storedPreview('discard-race-' + phase)
    session.start(context, async () => { throw new Error('not ready') })
    await vi.waitFor(() => expect(session.snapshot().status).toBe('failed'))
    let resume!: () => void
    const gate = new Promise<void>(resolve => { resume = resolve })
    update.mockImplementationOnce(async change => {
      if (phase === 'queued') await gate
      await persist(change)
      if (phase === 'saving') await gate
    })
    const old = session.discardForSwitch(context)
    const next = { ...context }
    session.start(next, async () => review)
    await vi.waitFor(() => expect(session.snapshot().status).toBe('ready'))
    const newId = session.checkpointId()
    resume()
    await expect(old).rejects.toThrow('预览已变更')
    expect(session.snapshot().context).toBe(next)
    expect(read().pendingImageWriting?.id).toBe(newId)
    expect(session.checkpointId()).toBe(newId)
  })

  it('重启后能打开已核对的那批提示词，包括手动改写，并等待用户确认生图', async () => {
    let disk: LibraryDocument = structuredClone(review.document)
    const library = {
      snapshot: () => ({ document: disk }),
      update: async (change: (doc: LibraryDocument) => LibraryDocument) => { disk = structuredClone(change(disk)) },
    } as LibrarySession
    const first = getDramaGenerationPreview('before-restart')
    first.attach(library)
    first.start(context, async () => {
      expect(disk.pendingImageWriting?.context.ids).toEqual(context.ids)
      return review
    })
    await vi.waitFor(() => expect(first.snapshot().status).toBe('ready'))
    first.editWriting('coat', { prompt: '红色外套' })
    first.flushEdits()
    // An unrelated image may have finished while the preview was closed.
    disk.generation.prop = { status: 'ready', history: [] }
    const reopened = getDramaGenerationPreview('after-restart')
    reopened.attach(library)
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
    session.editWriting('coat', { negativePrompt: '' })
    session.editWriting('lead', { prompt: '不能改的已提交任务' })
    const edited = getDramaGenerationPreview('edit-batch-text').snapshot().review?.writing
    expect(edited?.get('coat')).toEqual({ prompt: '  白色外套\n\n保持构图。\n', negativePrompt: '',
      profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' }, editedFrom: original.profile, promptSkillId: 'costume' })
    expect(edited?.get('lead')).toBe(original)
    expect(writing.get('coat')?.prompt).toBe('蓝色外套')
    session.editWriting('coat')
    expect(session.snapshot().review?.writing.get('coat')).toBe(original)
    session.clear()
  })

  it('keeps an explicitly chosen language and separate saved prompt fields through a second edit in preview', async () => {
    const session = getDramaGenerationPreview('edit-saved-prompt-again')
    const source = { mode: 'external' as const, source: '造型', fingerprint: 'file-version' }
    const original = { prompt: 'A street sign', negativePrompt: 'watermark', verbatimPromptFields: true as const, promptLanguage: 'en' as const,
      profile: { mode: 'asset' as const, source: '本次手动编辑', fingerprint: '' }, editedFrom: source }
    session.start(context, async () => ({ ...review, writing: new Map([['coat', original]]) }))
    await Promise.resolve()
    session.editWriting('coat', { prompt: 'A street sign reading “English:”' })
    expect(session.snapshot().review?.writing.get('coat')).toEqual({ ...original, prompt: 'A street sign reading “English:”' })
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

  it('invalidates a background or reopened preview when the project language changes', async () => {
    const session = getDramaGenerationPreview('change-language')
    let finish!: (value: DramaGenerationReview) => void
    let signal!: AbortSignal
    session.start(context, active => {
      signal = active
      return new Promise(resolve => { finish = resolve })
    })
    session.invalidateLanguage('en')
    expect(signal.aborted).toBe(false)
    session.invalidateLanguage('zh')
    expect(signal.aborted).toBe(true)
    session.start({ ...context, imagePromptLanguage: 'zh' }, async () => review)
    finish(review)
    await Promise.resolve()
    expect(session.snapshot()).toMatchObject({ status: 'ready', context: { imagePromptLanguage: 'zh' } })
    getDramaGenerationPreview('change-language').invalidateLanguage('en')
    expect(session.snapshot().status).toBe('idle')
  })
})
