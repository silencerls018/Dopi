import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskRequestDto } from '../api/taskApi'
import type { DramaAsset } from './model'
import { generateDramaImage } from './generationTransport'
import { runDramaGenerationBatch, type DramaGenerationRecord } from './generation'
import { directDramaImageWriting } from './generationReferences'
import { parseSingleAssetWriting } from './promptRewrite'

const { submit } = vi.hoisted(() => ({ submit: vi.fn() }))
vi.mock('../api/taskApi', async (original) => ({ ...await original<typeof import('../api/taskApi')>(), runWorkbenchTaskByVendor: submit,
  mintSpendGrant: vi.fn(async () => 'test-grant') }))
vi.mock('../../config/modelCatalogCache', async (original) => ({
  ...await original<typeof import('../../config/modelCatalogCache')>(),
  preloadModelOptions: async () => [{ value: 'agnes-image-2.1-flash', modelKey: 'agnes-image-2.1-flash', vendor: 'agnes', label: 'Agnes Image' },
    { value: 'qwen-image-2.0', modelKey: 'qwen-image-2.0', vendor: 'apimart', label: 'Qwen Image',
      meta: { parameterControls: [{ key: 'negative_prompt', label: '负向提示词', type: 'text', defaultValue: 'model default' }] } },
    { value: 'custom-negative', modelKey: 'custom-negative', vendor: 'custom', label: '可选负向',
      meta: { parameterControls: [{ key: 'negative_prompt', label: '负向提示词', type: 'text', optional: true }] } },
    { value: 'mj-v8.2', modelKey: 'mj-v8.2', vendor: 'libtv-live', label: 'Style Image V8.2' },
    { value: 'libtv-sizing', modelKey: 'libtv-sizing', vendor: 'libtv-live', label: '自动尺寸测试模型',
      meta: { libtvSchema: { modelKey: 'libtv-sizing', modality: 'image', properties: {
        modeType: { items: { image2image: [1, 4] } }, ratio: { enum: ['auto', '16:9'], default: 'auto' },
        resolution: { enum: ['2K', '4K'], default: '2K', lockedWhen: { ratio: 'auto' } }, strength: ['low', 'high'],
      }, config: { generateTypes: { text: true },
        settings: { text2image: ['ratio', 'resolution'], image2image: ['ratio', 'resolution', 'strength'] } } } } },
    { value: 'custom-t2i', modelKey: 'custom-t2i', vendor: 'custom', label: '纯文生图',
      meta: { imageOptions: { supportsReferenceImages: false } } }],
}))
vi.mock('../api/modelCatalogApi', async (original) => ({
  ...await original<typeof import('../api/modelCatalogApi')>(),
  listWorkbenchModelCatalogVendors: async () => { throw new Error('使用测试模型目录') },
}))

const sourceUrl = 'oxlyc-local://asset/project-a/.oxlyc/drama-media/reference.png'
const resultUrl = 'oxlyc-local://asset/project-a/output/new.png'
const asset: DramaAsset = { id: 'variant', name: '夜装', category: 'character', prompt: '肖像', subject: '小雨', subjectId: 'r1',
  isLead: false, sourcePrompt: '', scope: '', variant: '', archived: false, sourceName: '', canonicalName: '', usages: [], states: [],
  dependencies: [{ sourceId: 'base', sourceName: '定妆', editPrompt: '保持原有面部特征' }] }

describe('剧集资产生成请求', () => {
  beforeEach(() => {
    submit.mockReset()
    submit.mockImplementation(async (_vendor, request: TaskRequestDto) => ({
      id: 'task-1', status: 'succeeded', kind: request.kind, assets: [{ type: 'image', url: resultUrl }], raw: {},
    }))
  })
  it('保留同一回执中所有不同的候选图及其返回顺序', async () => {
    submit.mockResolvedValueOnce({ id:'multi', status:'succeeded', kind:'text_to_image',
      assets:[{type:'image',url:resultUrl}, {type:'image',url:sourceUrl}, {type:'image',url:resultUrl}], raw:{} })
    expect(await generateDramaImage({ projectId:'project-a', asset:{...asset,dependencies:[]}, references:[],
      grantId:'authorized', runId:'multi-run', onQuery:vi.fn() })).toEqual([resultUrl, sourceUrl])
  })
  it.each(['en', 'zh'] as const)('直接生图和 Skill 写词只发送选定的 %s 正文，图片回执记录相同内容', async language => {
    const prompt = '中文：雨中的车票。\nEnglish: A rain-soaked ticket.'
    const negative = '中文：水印\nEnglish: watermark'
    const card = { ...asset, category: 'prop' as const, prompt, dependencies: [] }
    const records: Record<string, DramaGenerationRecord> = {}
    const options = { projectId: 'project-a', assets: [card], modelKey: 'qwen-image-2.0', vendor: 'apimart', imagePromptLanguage: language,
      readRecords: () => records, onUpdate: (id: string, value: DramaGenerationRecord) => { records[id] = value },
      bindImage: async () => ({ mediaKey: 'ticket-' + submit.mock.calls.length, projectId: 'project-a', url: resultUrl, name: '图' }) }
    const expected = language === 'en' ? { prompt: 'A rain-soaked ticket.', negativePrompt: 'watermark' } : { prompt: '雨中的车票。', negativePrompt: '水印' }
    const preview = directDramaImageWriting(card, undefined, undefined, [], undefined, language)
    expect(preview).toMatchObject({ prompt: expected.prompt, promptLanguage: language })
    await runDramaGenerationBatch({ ...options, imageSettings: { negative_prompt: negative } })
    const skill = parseSingleAssetWriting(['## Creative Meeting', '讨论记录', '## FINAL PROMPT (English)', 'A rain-soaked ticket.',
      '## 最终提示词（中文）', '雨中的车票。', '## NEGATIVE PROMPT (英文)', 'watermark', '### Self-check', 'Character count: 9',
      '## 负向提示词（中文）', '水印', '### 自检报告', '- 未交付项：无'].join('\n'), card, true, language)
    await runDramaGenerationBatch({ ...options, regenerateIds: [card.id], reviewedWriting: new Map([[card.id,
      { ...skill, profile: { mode: 'external', source: '测试 Skill', fingerprint: 'v1' } }]]) })
    expect(submit).toHaveBeenCalledTimes(2)
    const title = language === 'en' ? '## NEGATIVE PROMPT (英文)' : '## 负向提示词（中文）'
    const bodies = [expected.prompt, [expected.prompt, title, expected.negativePrompt].join('\n')]
    for (const [index, [, dto]] of submit.mock.calls.entries()) {
      expect(dto.prompt).toBe(bodies[index])
      expect(dto.extras).not.toHaveProperty('negative_prompt')
      const receipt = records[card.id].writingByImage?.['ticket-' + (index + 1)]
      expect(receipt).toMatchObject({ prompt: dto.prompt, promptLanguage: language })
      expect(receipt?.negativePrompt).toBeUndefined()
    }
    expect(card.prompt).toBe(prompt)
  })
  it('从实际图片模型档案选择改图模式，把参考、编辑提示、项目、授权和幂等键传给任务服务', async () => {
    const checkpoint = vi.fn()
    const result = await generateDramaImage({ projectId: 'project-a', asset, references: [sourceUrl],
      grantId: 'authorized', runId: 'one-run', onQuery: checkpoint, regenerate: true })
    expect(result).toBe(resultUrl)
    expect(submit.mock.calls[0].slice(0, 2)).toEqual(['agnes', expect.objectContaining({
      kind: 'image_edit', prompt: expect.stringContaining('保持原有面部特征'),
      extras: expect.objectContaining({ grantId: 'authorized', nodeId: 'variant', projectId: 'project-a',
        idempotencyKey: 'one-run', forceRerun: true, referenceImages: [sourceUrl] }),
    })])
    expect(checkpoint).toHaveBeenCalledWith(expect.objectContaining({ vendor: 'agnes', taskKind: 'image_edit' }))
  })
  it('无参考走文生图；超过参考槽容量时在提交前报错', async () => {
    const request = { projectId: 'project-a', asset, references: [] as string[], grantId: 'ok', runId: 'k', onQuery: vi.fn() }
    await expect(generateDramaImage(request)).rejects.toThrow('同一角色的底图')
    await generateDramaImage({ ...request, asset: { ...asset, dependencies: [] } })
    expect(submit.mock.calls[0].slice(0, 2)).toEqual(['agnes', expect.objectContaining({ kind: 'text_to_image' })])
    await expect(generateDramaImage({ ...request, references: Array.from({ length: 7 }, (_, i) => sourceUrl + i) })).rejects.toThrow('全部参考图')
    expect(submit).toHaveBeenCalledTimes(1)
  })
  it('自配目录模型显式不支持参考图时保留用户选择并阻止付费任务', async () => {
    await expect(generateDramaImage({ projectId: 'project-a', asset: { ...asset, dependencies: [] }, references: [sourceUrl],
      modelKey: 'custom-t2i', vendor: 'custom', grantId: 'authorized', runId: 'custom', onQuery: vi.fn() })).rejects.toThrow('全部参考图')
    expect(submit).not.toHaveBeenCalled()
  })
  it('角色换装的双图按图1身份、图2服装的预览顺序发送到图片模型', async () => {
    const clothingUrl = sourceUrl.replace('reference.png', 'outfit.png')
    const writing = { prompt: 'Use image 1 for identity and image 2 for the clothing.',
      profile: { mode: 'asset' as const, source: '本次服装要求' as const, fingerprint: '' as const } }
    await generateDramaImage({ projectId: 'project-a', asset, references: [sourceUrl, clothingUrl], writing,
      grantId: 'authorized', runId: 'two-images', onQuery: vi.fn() })
    expect(submit.mock.calls[0][1]).toMatchObject({ kind: 'image_edit', prompt: writing.prompt,
      extras: { referenceImages: [sourceUrl, clothingUrl] } })
  })
  it('三视图以定稿图为唯一参考，保留画布原词，沿用竖幅默认并允许覆盖', async () => {
    const prompt = '正面、侧面、背面。保持这个角色的五官和服装。'
    const input = { projectId: 'project-a', asset, references: [sourceUrl], modelKey: 'mj-v8.2', vendor: 'libtv-live',
      runId: 'sheet', grantId: 'authorized', turnaround: true, onQuery: vi.fn(),
      writing: { prompt, profile: { mode: 'asset' as const, source: '图片节点 · 人物三视图' as const, fingerprint: '' as const } } }
    await generateDramaImage(input)
    expect(submit.mock.calls[0][1]).toMatchObject({ kind: 'image_edit', prompt, extras: { ratio: '9:16', referenceImages: [sourceUrl] } })
    await generateDramaImage({ ...input, imageSettings: { ratio: '3:4' } })
    expect(submit.mock.calls[1][1]).toMatchObject({ prompt, extras: { ratio: '3:4' } })
    await expect(generateDramaImage({ ...input, references: [] })).rejects.toThrow('定稿底图')
    const withNegative = { ...input, writing: { ...input.writing, negativePrompt: 'extra figure' } }
    await generateDramaImage(withNegative)
    expect(submit.mock.calls[2][1].prompt).toBe(prompt + '\n\nNegative prompt: extra figure')
    await generateDramaImage({ ...withNegative, replayLegacyTurnaround: true })
    expect(submit.mock.calls[3][1].prompt).toBe(prompt)
  })
  it.each(['1:2', '9:21', '16:9'])('混合资产按所选 %s 解锁分辨率，保留各自的文生图和图生图参数', async ratio => {
    const input = { projectId: 'project-a', modelKey: 'libtv-sizing', vendor: 'libtv-live', grantId: 'authorized',
      onQuery: vi.fn(), imageSettings: { ratio, resolution: '4K', strength: 'high',
        archetype: { id: 'libtv-schema:libtv-sizing', modeId: 't2i' } } }
    await generateDramaImage({ ...input, asset: { ...asset, dependencies: [] }, references: [], runId: 'portrait' })
    await generateDramaImage({ ...input, asset, references: [sourceUrl], runId: 'outfit' })
    const [text, edit] = submit.mock.calls.map(([, request]) => request)
    expect(text).toMatchObject({ kind: 'text_to_image', extras: { ratio, resolution: '4K' } })
    expect(text.extras).not.toHaveProperty('strength')
    expect(edit).toMatchObject({ kind: 'image_edit', extras: { ratio, resolution: '4K', strength: 'high' } })
  })
  it('自动尺寸仍忽略已锁定的分辨率', async () => {
    await generateDramaImage({ projectId: 'project-a', modelKey: 'libtv-sizing', vendor: 'libtv-live', grantId: 'authorized',
      asset: { ...asset, dependencies: [] }, references: [], runId: 'auto', onQuery: vi.fn(),
      imageSettings: { ratio: 'auto', resolution: '4K' } })
    expect(submit.mock.calls[0][1].extras).toMatchObject({ ratio: 'auto' })
    expect(submit.mock.calls[0][1].extras).not.toHaveProperty('resolution')
  })
  it('用同一画布模型的比例、固定四张和高级参数提交整批，派生造型自动改用参考图', async () => {
    const input = { projectId: 'project-a', asset: { ...asset, dependencies: [] }, modelKey: 'mj-v8.2', vendor: 'libtv-live',
      runId: 'style', grantId: 'authorized', onQuery: vi.fn(), imageSettings: {
        ratio: '3:4', count: 4, stylize: 280, weird: 0, chaos: 16, grantId: 'stale', unknownParameter: true,
      } }
    await generateDramaImage({ ...input, references: [] })
    await generateDramaImage({ ...input, asset, references: [sourceUrl] })
    for (const [, req] of submit.mock.calls) {
      expect(req.extras).toMatchObject({ ratio: '3:4', count: 4, stylize: 280, weird: 0, chaos: 16, grantId: 'authorized' })
      expect(req.extras).not.toHaveProperty('unknownParameter')
    }
    expect(submit.mock.calls[0][1].kind).toBe('text_to_image')
    expect(submit.mock.calls[1][1]).toMatchObject({ kind: 'image_edit', extras: { referenceImages: [sourceUrl] } })
  })
  it('即使图片模型提供单独参数，旧项目的两段也只作为一份正文发送，原任务续传保持旧协议', async () => {
    const writing = { prompt: 'The red ticket rests on worn oak.', negativePrompt: 'plastic texture',
      profile: { mode: 'external' as const, source: 'cinematic-director', fingerprint: 'v2' } }
    const input = { projectId: 'project-a', asset: { ...asset, dependencies: [] }, writing, references: [sourceUrl],
      grantId: 'ok', runId: 'written', onQuery: vi.fn() }
    await generateDramaImage(input)
    expect(submit.mock.calls[0][1]).toMatchObject({ prompt: writing.prompt + '\n\nNegative prompt: plastic texture',
      extras: { referenceImages: [sourceUrl] } })
    await generateDramaImage({ ...input, modelKey: 'qwen-image-2.0', vendor: 'apimart' })
    await generateDramaImage({ ...input, modelKey: 'custom-negative', vendor: 'custom' })
    for (const [, request] of submit.mock.calls) {
      expect(request.prompt).toBe(writing.prompt + '\n\nNegative prompt: plastic texture')
      expect(request.extras).not.toHaveProperty('negative_prompt')
    }
    await generateDramaImage({ ...input, replay: true, modelKey: 'custom-negative', vendor: 'custom' })
    expect(submit.mock.calls[3][1]).toMatchObject({ prompt: writing.prompt, extras: { negative_prompt: 'plastic texture' } })
  })
  it('新任务只发送可见正文，不附加画布参数或模型默认值', async () => {
    const writing = { prompt: 'An empty office.', profile: { mode: 'external' as const, source: 'my-skill', fingerprint: 'v1' } }
    const input = { projectId: 'project-a', asset: { ...asset, dependencies: [] }, writing, references: [],
      modelKey: 'qwen-image-2.0', vendor: 'apimart', grantId: 'ok', runId: 'preview', onQuery: vi.fn() }
    await generateDramaImage(input)
    expect(submit.mock.calls[0][1].prompt).toBe(writing.prompt)
    expect(submit.mock.calls[0][1].extras).not.toHaveProperty('negative_prompt')
    await generateDramaImage({ ...input, imageSettings: { negative_prompt: 'posters' } })
    expect(submit.mock.calls[1][1].prompt).toBe(writing.prompt)
    expect(submit.mock.calls[1][1].extras).not.toHaveProperty('negative_prompt')
    const prompt = 'An office.\n负面提示词：海报\n--no text'
    await generateDramaImage({ ...input, writing: { ...writing, prompt } })
    expect(submit.mock.calls[2][1].prompt).toBe(prompt)
    expect(submit.mock.calls[2][1].extras).not.toHaveProperty('negative_prompt')
  })
  it('所选 Skill 的成品原样进入图片任务', async () => {
    const prompt = 'A quiet office. --no posters, people --ar 16:9'
    const writing = { prompt, profile: { mode: 'external' as const, source: 'my-skill', fingerprint: 'v2' } }
    const input = { projectId: 'project-a', asset: { ...asset, dependencies: [] }, writing, references: [],
      modelKey: 'mj-v8.2', vendor: 'libtv-live', grantId: 'ok', runId: 'native', onQuery: vi.fn() }
    await generateDramaImage(input)
    expect(submit.mock.calls[0][1].prompt).toBe(prompt)
    expect(submit.mock.calls[0][1].extras).not.toHaveProperty('negative_prompt')
  })
  it('已有定妆只换服装时提交衣装变化，初始定妆仍提交完整人物词', async () => {
    const portrait = '主体三视图从左到右排列。全身：上身穿黑色衬衫；身材高大。脸部：方下颌，鼻梁高。'
    const change = '给图1中的人物换上素色圆领短袖，裤子换成深灰棉质直筒运动裤。'
    const base = { ...asset, id: 'lead', prompt: portrait, sourcePrompt: portrait, dependencies: [] }
    const outfit: DramaAsset = { ...asset, prompt: portrait, sourcePrompt: portrait,
      dependencies: [{ sourceName: '定妆', sourceId: base.id, editKind: 'wardrobe', editPrompt: change }] }
    const request = { projectId: 'project-a', grantId: 'authorized', runId: 'outfit-test', onQuery: vi.fn() }
    await generateDramaImage({ ...request, asset: base, references: [] })
    await expect(generateDramaImage({ ...request, asset: outfit, references: [] })).rejects.toThrow('定妆底图')
    await generateDramaImage({ ...request, asset: outfit, references: [sourceUrl] })
    expect(submit.mock.calls.map(call => [call[1].kind, call[1].prompt])).toEqual([
      ['text_to_image', portrait], ['image_edit', '保留图1人物的长相、发型、体型和构图，仅调整衣装。' + change],
    ])
    expect(submit.mock.calls[1][1].extras.referenceImages).toEqual([sourceUrl])
  })
})
