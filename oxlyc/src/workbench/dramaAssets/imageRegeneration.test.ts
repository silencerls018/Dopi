import { describe, expect, it } from 'vitest'
import { buildDramaGenerationPlan, type DramaGenerationRecord, type DramaImageRef } from './generation'
import { currentImagePrompt, imageVersionWriting } from './imageRegeneration'
import { dramaReferenceInputs } from './generationReferences'
import { resolveDramaImageWriting, type DramaImageWriting } from './generationWriting'
import type { DramaAsset } from './model'

const image = (mediaKey: string): DramaImageRef => ({ projectId: 'p', mediaKey, url: 'local://' + mediaKey, name: mediaKey })
const final = image('final')
const latest = image('latest')
const receipt: DramaImageWriting = {
  prompt: 'Very long text. '.repeat(139), negativePrompt: 'No watermark.',
  promptSkillId: 'archived', inputHash: 'old-model',
  profile: { mode: 'external', source: 'original', fingerprint: 'old' },
}
const record: DramaGenerationRecord = {
  status: 'ready', history: [latest, final], selected: final,
  writingByImage: { final: receipt, latest: { ...receipt, prompt: 'New candidate' } },
}

describe('重新生成', () => {
  it('按展示版本读取正负字段，定稿、暂用和候选不互相覆盖', () => {
    expect(currentImagePrompt('a', record)).toEqual({
      assetId: 'a', mediaKey: 'final', prompt: receipt.prompt, negativePrompt: receipt.negativePrompt,
    })
    expect(currentImagePrompt('a', { ...record, provisional: latest })?.prompt).toBe('New candidate')
    expect(currentImagePrompt('a', { ...record, selected: undefined })?.mediaKey).toBe('latest')
    expect(currentImagePrompt('a', { ...record, selected: image('uploaded') })).toBeUndefined()
  })

  it('优先复用手改版，包括清空负向词，原图和 Skill 记录不变', () => {
    const edit = { prompt: 'Blue shirt.\nNegative prompt: a literal printed caption.' }
    const version = currentImagePrompt('a', { ...record, editedPrompts: { final: edit } })!
    expect(version.prompt).toBe(edit.prompt)
    expect(version.negativePrompt).toBeUndefined()
    const writing = imageVersionWriting(version, { ...edit, negativePrompt: '' })
    expect(resolveDramaImageWriting(writing).prompt).toBe(edit.prompt)
    expect(writing.negativePrompt).toBe('')
    expect(writing.inputHash).toBeUndefined()
    expect(writing.promptSkillId).toBeUndefined()
    expect(record.writingByImage?.final).toEqual(receipt)
  })

  it('仅在复用时排除旧版自动报告，手改内容逐字保留', () => {
    const withReport = { ...receipt, negativePrompt: 'No logos.\n\n执行要点\n\n- 模型路线：自然语言\n- 字数：正向 2220 字符' }
    const source = { ...record, writingByImage: { final: withReport } }
    expect(currentImagePrompt('a', source)?.negativePrompt).toBe('No logos.')
    expect(currentImagePrompt('a', { ...source, editedPrompts: { final: withReport } })?.negativePrompt).toBe(withReport.negativePrompt)
    expect(source.writingByImage.final.negativePrompt).toContain('执行要点')
  })

  it('不把三视图、进行中和待找回任务作为普通重画', () => {
    expect(currentImagePrompt('a', { ...record, turnaroundSources: { final: 'portrait' } })).toBeUndefined()
    for (const status of ['running', 'recoverable'] as const) {
      expect(currentImagePrompt('a', { ...record, status, runId: 'pending' })).toBeUndefined()
    }
  })

  it.each(['character', 'scene', 'prop'] as const)('%s 只允许按本资产中仍存在的候选图修改，不能悄悄换成定稿图或文生图', category => {
    const asset: DramaAsset = { id: 'a', name: '林', category, canonicalName: '林', subject: '林',
      subjectId: 'a', prompt: '', sourcePrompt: '', sourceName: '', variant: '', scope: '', isLead: true,
      archived: false, usages: [], states: [], dependencies: [] }
    const selected = { a: { image: latest, sourceId: 'a', sourceName: '本张候选', ownVersion: true as const } }
    expect(dramaReferenceInputs(asset, { a: record }, selected)).toEqual([{ ...selected.a, pinned: true }])
    expect(dramaReferenceInputs(asset, { a: { ...record, status: 'running', runId: 'active' } }, selected)).toEqual([])
    const plan = (sourceId: string, ref: DramaImageRef) => buildDramaGenerationPlan([asset, { ...asset, id: 'b' }],
      { a: record, b: record }, { projectId: 'p', assetIds: ['a'], regenerateIds: ['a'], assetPromptDrafts: { a: '换衣服' },
        referenceOverrides: { a: { image: ref, sourceId, sourceName: '当前候选', ownVersion: true } } })
    expect(plan('a', latest).waves).toEqual([['a']])
    expect(plan('a', image('removed')).waves).toEqual([])
    expect(plan('a', { ...latest, url: 'other' }).waves).toEqual([])
    expect(plan('a', { ...latest, projectId: 'other' }).waves).toEqual([])
    expect(plan('b', latest).waves).toEqual([])
  })
})
