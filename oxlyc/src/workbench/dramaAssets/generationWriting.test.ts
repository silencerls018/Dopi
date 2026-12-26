import { beforeEach, expect, it, vi } from 'vitest'
import { mintSpendGrant } from '../api/taskApi'
import { runDramaGenerationBatch, type DramaGenerationRecord } from './generation'
import { generateDramaImage } from './generationTransport'
import { applyDramaNegativePrompt, prepareDramaImageWriting, resolveDramaImageWriting, savedDramaSkillPrompt, stateGenerationPrompt, storeDramaSkillPrompt } from './generationWriting'
import { directDramaImageWriting } from './generationReferences'
import { requestSkillWorkDraft } from './skillAssistant'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { activeSavedGenerationPromptWriting, readSavedGenerationPrompt, updateSavedGenerationPromptDraft } from './savedGenerationPromptDraft'

const api = vi.hoisted(() => ({
  skillInfo: vi.fn(async () => ({ name: 'drama-master-table', references: [] })),
  bindWritingSkill: vi.fn(), readWritingSkillFile: vi.fn(),
  listExecutionApis: vi.fn(), writeWithApi: vi.fn(), cancelWritingApi: vi.fn(),
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: api }) }))
vi.mock('../api/taskApi', () => ({ mintSpendGrant: vi.fn(async () => 'test-grant') }))
vi.mock('./skillAssistant', () => ({ requestSkillWorkDraft: vi.fn() }))
vi.mock('./generationTransport', () => ({ generateDramaImage: vi.fn(async () => 'mock:image'), recoverDramaImage: vi.fn(), DramaProviderFailure: Error }))

const card: DramaAsset = { id: 'ticket', name: '红票', canonicalName: '红票', prompt: '', sourcePrompt: '', category: 'prop',
  sourceName: '', subject: '', subjectId: '', variant: '', scope: '', isLead: false, archived: false, usages: [], states: [], dependencies: [] }
const doc: LibraryDocument = { version: 1, layout: {}, generation: {}, library: { version: 1, title: '末班车', assets: [card], scenes: [] } }
const input = { doc, projectId: 'p', canvasId: 'c', promptSkillId: 'local:director', assets: [card],
  preferences: { mode: 'native' as const, agent: 'codex' as const, modelsByAgent: {}, effortsByAgent: {}, contextsByAgent: {} },
  signal: new AbortController().signal, onStatus: vi.fn() }
function options() {
  const records: Record<string, DramaGenerationRecord> = {}
  return { projectId: 'p', assets: [card], writeMissingPrompts: true,
    prepareWriting: (assets: DramaAsset[]) => prepareDramaImageWriting({ ...input, assets }),
    readRecords: () => records, onUpdate: async (id: string, rec: DramaGenerationRecord) => { records[id] = rec },
    bindImage: async () => ({ url: 'mock:image', name: 'ticket.png', projectId: 'p', mediaKey: 'ticket.png' }) }
}
beforeEach(() => vi.clearAllMocks())

it('combines old fields once after JSON recovery, preserving literal prop text that resembles prompt headings', async () => {
  const asset = { ...card, prompt: '原卡片词' }
  const source = { kind: 'asset' } as const
  const row = readSavedGenerationPrompt(doc, asset, source, 'zh')
  const prompt = '道具展示卡有如下三行字。\n中文：候车室\nEnglish: Waiting Room\n负向提示词：此处是道具上的原字。'
  const negativePrompt = '中文：破损的路牌\nEnglish: Broken signs'
  const drafts = updateSavedGenerationPromptDraft({}, row, { prompt, negativePrompt })
  const confirmed = activeSavedGenerationPromptWriting(doc, asset, source, drafts)!
  const recovered = JSON.parse(JSON.stringify(confirmed))
  const reviewedWriting = new Map([[asset.id, recovered]])
  await runDramaGenerationBatch({ ...options(), assets: [asset], reviewedWriting, imagePromptLanguage: 'en' })
  expect(generateDramaImage).toHaveBeenCalledWith(expect.objectContaining({ writing: expect.objectContaining({
    prompt: prompt + '\n\nNegative prompt: ' + negativePrompt, verbatimPromptFields: true }) }))
  expect(vi.mocked(generateDramaImage).mock.calls[0][0].writing?.negativePrompt).toBeUndefined()
  expect(requestSkillWorkDraft).not.toHaveBeenCalled()
  expect(resolveDramaImageWriting({ prompt: '中文：候车室\nEnglish: Waiting Room', negativePrompt, profile: confirmed.profile }, 'en'))
    .toMatchObject({ prompt: 'Waiting Room', negativePrompt: 'Broken signs' })
})

it('独立保存同一资产的两个 Skill，迁移未生图的旧缓存，只读取所选 Skill', () => {
  const profile = { mode: 'external', source: '电影', fingerprint: 'same-display-name' } as const
  const first = { prompt: '第一份自定义 Skill 的成品词', negativePrompt: '第一份负向词', profile, promptSkillId: 'local:first' }
  const second = { prompt: '第二份自定义 Skill 的成品词', profile, promptSkillId: 'local:second' }
  const builtin = { prompt: '内置成品词', profile: { ...profile, mode: 'builtin' as const }, promptSkillId: '' }
  const legacy = { ...doc, preparedImageWriting: { [card.id]: first } }
  expect(savedDramaSkillPrompt(legacy, card.id, 'local:first')).toEqual(first)
  expect(savedDramaSkillPrompt(legacy, card.id, 'local:second')).toBeUndefined()
  const saved = structuredClone(storeDramaSkillPrompt(storeDramaSkillPrompt(legacy, card.id, second), card.id, builtin))
  expect(saved.preparedImageWriting?.[card.id]).toEqual(builtin)
  expect(savedDramaSkillPrompt(saved, card.id, 'local:first')).toEqual(first)
  expect(savedDramaSkillPrompt(saved, card.id, 'local:second')).toEqual(second)
  expect(savedDramaSkillPrompt(saved, card.id, '')).toEqual(builtin)
  expect(savedDramaSkillPrompt(saved, card.id, undefined)).toBeUndefined()
  expect(savedDramaSkillPrompt(saved, 'another-asset', 'local:first')).toBeUndefined()
})

it('重读旧 Skill 时过滤附带的检查报告，保留双语成品、存档和手动输入', () => {
  const profile = { mode: 'external', source: '电影', fingerprint: '1' } as const
  const promptSkillId = 'local:first'
  const negativePrompt = '中文：水印\n### 交付自检\n- 未交付项：无\nEnglish: watermark\n---\n- 字数：正向 40 字符'
  const original = { prompt: 'A red ticket.', negativePrompt, profile, promptSkillId }
  const saved = storeDramaSkillPrompt(doc, card.id, original)
  expect(savedDramaSkillPrompt(saved, card.id, promptSkillId)?.negativePrompt).toBe('中文：水印\nEnglish: watermark')
  expect(saved.preparedImageWriting?.[card.id]?.negativePrompt).toBe(negativePrompt)
  const manual = { ...original, verbatimPromptFields: true as const }
  expect(savedDramaSkillPrompt(storeDramaSkillPrompt(doc, card.id, manual), card.id, promptSkillId)).toEqual(manual)
})

it('只从同一 Skill 的普通出图历史读取原写词，忽略其他 Skill、三视图和版本改词', () => {
  const image = (mediaKey: string) => ({ mediaKey, url: 'test:' + mediaKey, projectId: 'p', name: mediaKey })
  const profile = { mode: 'external', source: '电影', fingerprint: 'same-display-name' } as const
  const skillId = 'local:writer'
  const receipt = { prompt: '成品词', negativePrompt: '出图时覆盖的负向词', skillNegativePrompt: '原负向词', profile, promptSkillId: skillId }
  const record: DramaGenerationRecord = { status: 'review', selected: image('older'),
    history: [image('other-skill'), image('manual'), image('turnaround'), image('matching'), image('older')],
    turnaroundSources: { turnaround: 'older' },
    editedPrompts: { matching: { prompt: '图片版本手动改词' } },
    writingByImage: { matching: receipt, 'other-skill': { ...receipt, prompt: '另一 Skill 的词', promptSkillId: 'local:other' },
      turnaround: { ...receipt, prompt: '三视图用词' }, older: { ...receipt, prompt: '更旧的定稿词' },
      manual: { ...receipt, prompt: '预览时手改的词', profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' }, editedFrom: profile } } }
  const history = { ...doc, generation: { [card.id]: record } }
  expect(savedDramaSkillPrompt(history, card.id, skillId)).toEqual({ prompt: '成品词', negativePrompt: '原负向词', profile, promptSkillId: skillId })
  const run = { ...receipt, prompt: '后续任务使用的该 Skill 成品词' }
  const latest = { ...history, generation: { [card.id]: { ...record, runWriting: run } } }
  expect(savedDramaSkillPrompt(latest, card.id, skillId)?.prompt).toBe(run.prompt)
  expect(savedDramaSkillPrompt(storeDramaSkillPrompt(latest, card.id, { ...receipt, prompt: '独立保存的新写词' }), card.id, skillId)?.prompt)
    .toBe('独立保存的新写词')
  expect(savedDramaSkillPrompt(history, card.id, 'local:unmatched')).toBeUndefined()
})

it('按每次生图语言读取写词回复、负向词和重试缓存，模型写作仍保留实际原文', async () => {
  api.bindWritingSkill.mockResolvedValue({ name: '双语', id: 'writing-bound:' + 'd'.repeat(64), fingerprint: 'd'.repeat(64) })
  const reply = ['Creative Meeting', '先分析材质。', 'FINAL PROMPT (English)', 'A ticket marked “京”. --ar 3:2', '最终提示词（中文）', '车票上印着“京”。 --ar 3:2',
    'NEGATIVE PROMPT (English)', 'glare', '负向提示词（中文）', '反光'].join('\n')
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(reply)
  const zhDoc = { ...doc, imagePromptLanguage: 'zh' as const }
  const settings = { ...input, doc: zhDoc, imageTarget: { modelKey: 'image' } }
  const chinese = (await prepareDramaImageWriting(settings)).get(card.id)!
  expect(chinese).toMatchObject({ prompt: '车票上印着“京”。 --ar 3:2\n负向提示词（中文）\n反光', promptLanguage: 'zh' })
  expect(chinese.negativePrompt).toBeUndefined()
  expect(vi.mocked(requestSkillWorkDraft).mock.calls[0][0].prompt).toContain('本次生图选择中文版本')
  const generation = { [card.id]: { status: 'failed' as const, history: [], runWriting: chinese } }
  await prepareDramaImageWriting({ ...settings, doc: { ...zhDoc, generation } })
  const english = (await prepareDramaImageWriting({ ...settings, doc: { ...doc, generation } })).get(card.id)!
  expect(english).toMatchObject({ prompt: 'A ticket marked “京”. --ar 3:2\nNEGATIVE PROMPT (English)\nglare', promptLanguage: 'en' })
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(2)
  expect(chinese.inputHash).not.toBe(english.inputHash)
})

it('双语资产先选正文并独立选负向，再带上随图物件和实际参考指令', () => {
  const prompt = '中文：雨中的车站。\nEnglish: A station in the rain.\nNegative prompt: 中文：雾霾\nEnglish: haze'
  const host = { ...card, id: 'station', prompt, category: 'scene' as const, dependencies: [
    { sourceId: 'photo', sourceName: '原图', editPrompt: '中文：保留原图的构图。\nEnglish: Keep the framing of image 1.' }] }
  const prop = { ...card, canonicalName: '末班车票', propProduction: { decision: 'integrated' as const, hostId: host.id } }
  const source = directDramaImageWriting(host, undefined, undefined, [host, prop])
  expect(source).toMatchObject({ prompt: 'Include these props in the image: 末班车票.\nA station in the rain.\n\nKeep the framing of image 1.', negativePrompt: 'haze', promptLanguage: 'en' })
  expect(resolveDramaImageWriting(source, 'en')).toBe(source)
  expect(host.prompt).toBe(prompt)
  const outfit = { sourceId: 'coat', sourceName: '服装照', image: { mediaKey: 'outfit', url: 'test', projectId: 'p', name: '外套' } }
  const clothing = directDramaImageWriting({ ...host, category: 'character' }, '中文：穿上红衣。\nEnglish: Wear the red coat.', outfit, [])
  expect(clothing.prompt).toContain('image 1')
  expect(clothing.prompt).toContain('image 2')
  expect(clothing.prompt).toContain('Wear the red coat.')
  expect(clothing.prompt).not.toContain('穿上红衣')
  expect(resolveDramaImageWriting({ prompt: 'FINAL PROMPT (English)\nA station.\nNEGATIVE PROMPT (English)\nhaze\n最终提示词（中文）\n车站。\n负向提示词（中文）\n雾霾',
    profile: { mode: 'asset', source: '资产提示词', fingerprint: '' } }, 'zh')).toMatchObject({ prompt: '最终提示词:\n车站。\n\n负向提示词:\n雾霾', promptLanguage: 'zh' })
  const zhNegativeOnly = '中文：旅客望向站台。\n负向提示词：水印、杂点\nEnglish: A passenger looks towards the platform.'
  const enNegativeOnly = '中文：旅客望向站台。\nEnglish: A passenger looks towards the platform.\nNegative Prompt: overexposure'
  const profile = { mode: 'asset', source: '资产提示词', fingerprint: '' } as const
  expect(resolveDramaImageWriting({ prompt: zhNegativeOnly, profile }, 'en')).toEqual({ prompt: 'A passenger looks towards the platform.', profile, promptLanguage: 'en' })
  expect(resolveDramaImageWriting({ prompt: enNegativeOnly, profile }, 'zh')).toEqual({ prompt: '旅客望向站台。', profile, promptLanguage: 'zh' })
  expect(resolveDramaImageWriting({ prompt: '安静的车站。\nNegative prompt: 中文：水印\nEnglish: watermark', profile }, 'en'))
    .toEqual({ prompt: '安静的车站。', profile, negativePrompt: 'watermark' })
  expect(() => resolveDramaImageWriting({ prompt: '安静的车站。\n负向提示词：过曝、水印。\nEnglish: A quiet station without reflections.', profile }, 'en'))
    .toThrow('中英文版本边界不清')
})

it('各状态生图独立选择语言和正负向词，手改默认状态时保留其余状态', () => {
  const dry = { label: '干燥', prompt: 'Dry coat.', negativePrompt: 'wet fabric', editPrompt: 'Keep the dry coat.' }
  const wet = { label: '淋湿', prompt: 'Rain-soaked coat.', negativePrompt: '中文：反光\nEnglish: glare',
    editPrompt: '中文：只让外套淋湿。\nEnglish: Wet only the coat.' }
  const defaultCard = dry.prompt + '\n\nNegative prompt: ' + dry.negativePrompt
  const asset: DramaAsset = { ...card, category: 'character', prompt: defaultCard, sourcePrompt: defaultCard, statePrompts: [dry, wet],
    dependencies: [{ sourceId: 'base', sourceName: '基准图', editPrompt: dry.editPrompt }] }
  const profile = { mode: 'asset', source: '资产状态提示词', fingerprint: '' } as const
  const wetChoice = { ...stateGenerationPrompt(asset, wet, false), profile }
  expect(resolveDramaImageWriting(wetChoice, 'zh')).toMatchObject({ stateLabel: '淋湿', prompt: '只让外套淋湿。', negativePrompt: '反光', promptLanguage: 'zh' })
  expect(resolveDramaImageWriting(wetChoice, 'en')).toMatchObject({ stateLabel: '淋湿', prompt: 'Wet only the coat.', negativePrompt: 'glare', promptLanguage: 'en' })

  expect(directDramaImageWriting(asset)).toMatchObject({ prompt: dry.editPrompt, negativePrompt: dry.negativePrompt })
  const edited = { ...asset, prompt: 'Only dry the left sleeve.' }
  expect(stateGenerationPrompt(edited, dry, true).negativePrompt).toBeUndefined()
  expect(directDramaImageWriting(edited).prompt).toBe(edited.prompt)
  expect(directDramaImageWriting(edited).negativePrompt).toBeUndefined()
  expect(stateGenerationPrompt(edited, wet, false)).toEqual(stateGenerationPrompt(asset, wet, false))

  const revisedNegative = { ...edited, prompt: edited.prompt + '\n\nNegative prompt: extra buttons' }
  expect(stateGenerationPrompt(revisedNegative, dry, true).prompt).toBe(revisedNegative.prompt)
  expect(directDramaImageWriting(revisedNegative).prompt).toBe(revisedNegative.prompt)
  const clearedNegative = directDramaImageWriting(asset, undefined, undefined, [], edited.prompt)
  expect(clearedNegative.prompt).toBe(edited.prompt)
  expect(clearedNegative.negativePrompt).toBeUndefined()
})

it('一次预览自动为同名资产分别写词，按请求归属保存普通文本', async () => {
  const other = { ...card, id: 'second-ticket', variant: '淋湿' }
  api.bindWritingSkill.mockResolvedValue({ name: '电影', id: 'writing-bound:' + 'b'.repeat(64), fingerprint: 'b'.repeat(64) })
  vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce('缺角的旧车票，红色票面。')
    .mockResolvedValueOnce('雨水沿着票面的折痕渗开。')
  const result = await prepareDramaImageWriting({ ...input, assets: [card, other], imageTarget: { modelKey: 'image' } })
  expect(result.get(card.id)?.prompt).toBe('缺角的旧车票，红色票面。')
  expect(result.get(other.id)?.prompt).toBe('雨水沿着票面的折痕渗开。')
  const calls = vi.mocked(requestSkillWorkDraft).mock.calls
  expect(calls.map(([call]) => JSON.parse(call.prompt.split('\n').at(-1)!).map((row: { id: string }) => row.id)))
    .toEqual([[card.id], [other.id]])
  expect(calls.every(([call]) => !call.prompt.includes('JSON'))).toBe(true)
  expect(generateDramaImage).not.toHaveBeenCalled()
})

it('重开项目后从第一项未落盘的提示词继续，同一名字的资产分别恢复', async () => {
  const other = { ...card, id: 'wet-ticket', variant: '淋湿' }
  const settings = { ...input, assets: [card, other], imageTarget: { modelKey: 'image' } }
  api.bindWritingSkill.mockResolvedValue({ name: '电影', id: 'writing-bound:' + 'b'.repeat(64), fingerprint: 'b'.repeat(64) })
  const journal: NonNullable<LibraryDocument['preparedImageWriting']> = {}
  vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce('旧车票的红色边缘。').mockRejectedValueOnce(new Error('断网'))
  await expect(prepareDramaImageWriting({ ...settings, savePrompt: async (id, value) => { journal[id] = value } })).rejects.toThrow('断网')
  expect(Object.keys(journal)).toEqual([card.id])
  vi.mocked(requestSkillWorkDraft).mockClear().mockResolvedValueOnce('雨水沿着车票滴落。')
  const onStatus = vi.fn()
  const restored = await prepareDramaImageWriting({ ...settings, onStatus, doc: { ...doc, preparedImageWriting: structuredClone(journal) } })
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(1)
  expect(onStatus).toHaveBeenCalledWith(expect.stringContaining('2/2'))
  expect(restored.get(card.id)?.prompt).toBe(journal[card.id].prompt)
  expect(restored.get(other.id)?.prompt).toBe('雨水沿着车票滴落。')
})

it('把拆解造型交给已选 Skill，手改、清空或更换服装图后不再附带自动要求', async () => {
  const look: DramaAsset = { ...card, category: 'character', name: '程安02',
    dependencies: [{ sourceId: 'base', sourceName: '程安', editPrompt: '' }],
    usages: [{ roleName: '程安', roleKey: 'A', sceneId: '02', sceneName: '工场', fragment: '坐起', fit: '穿工装裤。脊背浮现光纹。', state: '有｜双眼闭合。' }] }
  const settings = { ...input, assets: [look], imageTarget: { modelKey: 'image' } }
  api.bindWritingSkill.mockResolvedValue({ name: '电影', description: '', id: 'writing-bound:' + 'a'.repeat(64), fingerprint: 'a'.repeat(64) })
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: 'ticket', prompt: '保留背部光纹。' }] }))
  const saved = (await prepareDramaImageWriting(settings)).get('ticket')!
  const task = () => vi.mocked(requestSkillWorkDraft).mock.calls.at(-1)![0].prompt
  expect(task()).toContain('"breakdownLook":"沿用图1')
  expect(task()).toContain('脊背浮现光纹。双眼闭合。')
  expect(saved.promptSkillId).toBe(input.promptSkillId)
  await prepareDramaImageWriting({ ...settings, outfitNotes: { ticket: '把光纹调暗' } })
  expect(task()).toContain('"requestedLook":"把光纹调暗"')
  expect(task()).not.toContain('"breakdownLook"')
  expect(task()).not.toContain('"requestedOutfit"')
  await prepareDramaImageWriting({ ...settings, outfitNotes: { ticket: '' } })
  expect(task()).not.toContain('"breakdownLook"')
  const image = { sourceId: null, sourceName: '外衣', image: { mediaKey: 'photo', url: 'photo.png', projectId: 'p', name: '外衣.png' } }
  await prepareDramaImageWriting({ ...settings, outfitReferences: { ticket: image } })
  expect(task()).not.toContain('"breakdownLook"')
  expect(task()).toContain('"referenceImageRoles"')
})

it('将本次原型与穿搭要求提供给写词 Skill，更换服装或同名图片会重新写词', async () => {
  const portrait: DramaAsset = { ...card, category: 'character' }
  const chosen = { sourceId: null, sourceName: '角色原型', image: { mediaKey: 'photo1', url: 'photo1.png', projectId: 'p', name: '底图.png' } }
  const clothing = { ...chosen, sourceName: '服装节点', image: { ...chosen.image, mediaKey: 'jacket1', url: 'jacket1.png' } }
  const settings = { ...input, assets: [portrait], referenceOverrides: { ticket: chosen }, outfitReferences: { ticket: clothing },
    outfitNotes: { ticket: '红色丝绒外套' }, imageTarget: { modelKey: 'image' } }
  api.bindWritingSkill.mockResolvedValue({ name: '电影', description: '', id: 'writing-bound:' + 'a'.repeat(64), fingerprint: 'a'.repeat(64) })
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: 'ticket', prompt: 'Wear a velvet coat.' }] }))
  const saved = (await prepareDramaImageWriting(settings)).get('ticket')!
  const task = vi.mocked(requestSkillWorkDraft).mock.calls[0][0].prompt
  expect(task).not.toContain('普通人物底图采用单人定妆照')
  expect(task).toContain('"requestedOutfit":"红色丝绒外套"')
  expect(task).toContain('"characterReference":"角色原型"')
  expect(task).toContain('"name":"服装节点"')
  expect(task).toContain('"referenceImageRoles":{"image1":"角色原型')
  expect(task).toContain('"image2":"服装参考')
  const retry = { ...settings, doc: { ...doc, generation: { ticket: { status: 'failed' as const, history: [], runWriting: saved } } } }
  await prepareDramaImageWriting(retry)
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(1)
  await prepareDramaImageWriting({ ...retry, outfitNotes: { ticket: '白衬衫' } })
  await prepareDramaImageWriting({ ...retry, referenceOverrides: { ticket: { ...chosen, image: { ...chosen.image, mediaKey: 'photo2' } } } })
  await prepareDramaImageWriting({ ...retry, outfitReferences: { ticket: { ...clothing, image: { ...clothing.image, mediaKey: 'jacket2' } } } })
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(4)
})

it('通用写词 Skill 得到定妆背景建议与原文依据，成品按 Skill 原样送图', async () => {
  const profile = { source: 'ksrmj', mode: 'external' as const, fingerprint: '5'.repeat(64) }
  const old = 'Character reference. Full body, three-quarter stance, plain dark brown background.'
  const quote = '妮刻娅看见了，笑起来，向他伸出一只手。'
  const portrait: DramaAsset = { ...card, id: 'nycea', name: '妮刻娅', canonicalName: '妮刻娅（金织物寝衣）', category: 'character',
    prompt: old, sourcePrompt: old, writingProfile: profile, usages: [{ sceneId: '23', sceneName: '宫殿寝室',
      roleKey: 'nycea', roleName: '妮刻娅', fragment: '', fit: '金织物寝衣', state: '', quote }] }
  api.bindWritingSkill.mockResolvedValue({ name: profile.source, description: '', id: 'writing-bound:' + profile.fingerprint, fingerprint: profile.fingerprint })
  const still = 'A single live-action film still. Nycea reaches out from a couch in the palace bedchamber.'
  vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce(still)
  await runDramaGenerationBatch({ ...options(), assets: [portrait] })
  const task = vi.mocked(requestSkillWorkDraft).mock.calls[0][0].prompt
  for (const part of ['纯灰色背景', '一个机位', old, '宫殿寝室', quote]) expect(task).toContain(part)
  expect(generateDramaImage).toHaveBeenCalledWith(expect.objectContaining({ writing: expect.objectContaining({ prompt: still }) }))
  expect(portrait.prompt).toBe(old)
})

it.each([
  ['杂志肖像', '单人半身，腰部以上入镜。', '林岚穿灰色大衣，半身入镜。'],
  ['人物设定册', '请交付正、侧、背三视图。', '林岚穿灰色大衣，正、侧、背三视图。'],
])('首次定妆沿用所选 %s 的构图并逐字交给图片任务', async (name, rules, prompt) => {
  const portrait: DramaAsset = { ...card, id: 'cast', category: 'character', name: '林岚', canonicalName: '林岚' }
  const profile = { mode: 'external', source: name, fingerprint: 'c'.repeat(64), promptSkillId: input.promptSkillId }
  api.bindWritingSkill.mockResolvedValue({ name, description: '', id: 'writing-bound:' + profile.fingerprint, fingerprint: profile.fingerprint })
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: portrait.id, prompt }] }))
  const batch = options()
  await runDramaGenerationBatch({ ...batch, assets: [portrait] })
  const sent = vi.mocked(requestSkillWorkDraft).mock.calls[0][0].prompt
  expect(sent).not.toContain(rules)
  expect(vi.mocked(requestSkillWorkDraft).mock.calls[0][0].boundSkill).toMatchObject({ name, fingerprint: profile.fingerprint })
  expect(sent).not.toContain('完整前缀')
  expect(generateDramaImage).toHaveBeenCalledWith(expect.objectContaining({ writing: expect.objectContaining({ profile, prompt }) }))
})

it('视觉设定影响写词上下文和缓存，主动重写跳过两种复用路径并保留自定义 Skill 的成品', async () => {
  const profile = { source: 'custom', mode: 'external' as const, fingerprint: 'a'.repeat(64) }
  api.bindWritingSkill.mockResolvedValue({ name: profile.source, description: '', id: 'writing-bound:' + profile.fingerprint, fingerprint: profile.fingerprint })
  const signed = { ...card, prompt: '旧正文', writingProfile: profile }
  const options = { ...input, assets: [signed] }
  vi.mocked(requestSkillWorkDraft).mockResolvedValue('自定义正文。')
  expect((await prepareDramaImageWriting(options)).get(card.id)?.prompt).toBe('旧正文')
  await prepareDramaImageWriting({ ...options, forceRewrite: true })
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(1)
  const project = (value: string) => ({ ...doc, library: { ...doc.library,
    visualProfile: { fields: { era: { value, source: 'manual' as const } } } } })
  const prepared = (await prepareDramaImageWriting({ ...options, doc: project('新世纪') })).get(card.id)!
  expect(prepared.prompt).toBe('自定义正文。')
  expect(vi.mocked(requestSkillWorkDraft).mock.calls[1][0].prompt).toContain('新世纪')
  const cached = (era: string) => ({ ...options, doc: storeDramaSkillPrompt(project(era), card.id, prepared) })
  await prepareDramaImageWriting(cached('新世纪'))
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(2)
  await prepareDramaImageWriting({ ...cached('新世纪'), forceRewrite: true })
  await prepareDramaImageWriting(cached('近未来'))
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(4)
  expect(vi.mocked(requestSkillWorkDraft).mock.calls[3][0].prompt).toContain('近未来')
  expect(signed.prompt).toBe('旧正文')
})

it('读到替换后的规则才写词，已按当前版本确认的卡片直接送图，不改资产原词', async () => {
  const profile = { source: 'cinematic-director', mode: 'external' as const, fingerprint: 'a'.repeat(64) }
  api.bindWritingSkill.mockResolvedValue({ name: profile.source, description: '', id: 'writing-bound:' + profile.fingerprint, fingerprint: profile.fingerprint })
  const signed = { ...card, prompt: 'manually approved', writingProfile: profile }
  const reused = await prepareDramaImageWriting({ ...input, assets: [signed] })
  expect(reused.get(card.id)?.prompt).toBe('manually approved')
  expect(requestSkillWorkDraft).not.toHaveBeenCalled()

  api.bindWritingSkill.mockResolvedValue({ name: profile.source, description: '', id: 'writing-bound:' + 'b'.repeat(64), fingerprint: 'b'.repeat(64) })
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: card.id, prompt: 'Red stock under soft light.',
    negativePrompt: 'gloss' }] }))
  const batch = options()
  await runDramaGenerationBatch({ ...batch, assets: [signed] })
  expect(requestSkillWorkDraft).toHaveBeenCalledWith(expect.objectContaining({ boundSkill: expect.objectContaining({ fingerprint: 'b'.repeat(64) }) }))
  const written = { prompt: 'Red stock under soft light.\n\nNegative prompt: gloss', profile: { ...profile, fingerprint: 'b'.repeat(64), promptSkillId: input.promptSkillId } }
  expect(generateDramaImage).toHaveBeenCalledWith(expect.objectContaining({ writing: expect.objectContaining(written) }))
  const saved = batch.readRecords()[card.id].writingByImage?.['ticket.png']
  expect(saved).toMatchObject(written)
  const reopened = { ...input, doc: { ...doc, generation: batch.readRecords() } }
  expect((await prepareDramaImageWriting({ ...reopened, assets: [signed] })).get(card.id)).toEqual(saved)
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(1)
  await prepareDramaImageWriting({ ...reopened, assets: [{ ...signed, prompt: '票面改为蓝色' }] })
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(2)
  expect(signed.prompt).toBe('manually approved')
})

it('两个写词 Skill 的名称和文件完全相同时仍按各自的来源 ID 使用成品词', async () => {
  const fingerprint = 'c'.repeat(64)
  const bound = { name: '电影', id: 'writing-bound:' + fingerprint, fingerprint }
  api.bindWritingSkill.mockResolvedValue(bound)
  const signed = { ...card, prompt: '第一份已采纳的词', writingProfile: {
    mode: 'external' as const, source: bound.name, fingerprint, promptSkillId: 'local:first' } }
  const first = await prepareDramaImageWriting({ ...input, assets: [signed], promptSkillId: 'local:first' })
  expect(first.get(card.id)?.prompt).toBe(signed.prompt)
  expect(requestSkillWorkDraft).not.toHaveBeenCalled()
  vi.mocked(requestSkillWorkDraft).mockResolvedValueOnce('第二份独立成品。')
  const second = await prepareDramaImageWriting({ ...input, assets: [signed], promptSkillId: 'local:second' })
  expect(second.get(card.id)).toMatchObject({ prompt: '第二份独立成品。', profile: { promptSkillId: 'local:second' } })
})

it('缺词资产只在选定 Skill 后参与；选中的文件被移走时停止在写词阶段', async () => {
  api.bindWritingSkill.mockRejectedValue(new Error('所选的写词 Skill 已移除'))
  const batch = options()
  await expect(runDramaGenerationBatch(batch)).rejects.toThrow('已移除')
  expect(mintSpendGrant).not.toHaveBeenCalled()
  expect(generateDramaImage).not.toHaveBeenCalled()
  expect(await runDramaGenerationBatch({ ...batch, writeMissingPrompts: false })).toMatchObject({ blocked: [{ id: card.id, reason: '缺少图片提示词' }] })
})

it('失败任务沿用原 Skill 正负词，当次手改参数仅影响当次请求，旧回执无法还原时不复用手改负向词', async () => {
  api.bindWritingSkill.mockResolvedValue({ name: '导演', description: '', id: 'writing-bound:' + 'c'.repeat(64), fingerprint: 'c'.repeat(64) })
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: card.id, prompt: '蓝色车票', negativePrompt: '橙色' }] }))
  const written = (await prepareDramaImageWriting(input)).get(card.id)!
  const original = { ...written, prompt: '蓝色车票', negativePrompt: '橙色' }
  vi.mocked(requestSkillWorkDraft).mockClear()
  const overridden = applyDramaNegativePrompt(original, '当次特殊要求')
  const failed: DramaGenerationRecord = { status: 'failed', history: [], runWriting: overridden,
    runSettings: { imageSettings: { negative_prompt: '当次特殊要求' } } }
  const prepare = (rec: DramaGenerationRecord) => prepareDramaImageWriting({ ...input, doc: { ...doc, generation: { [card.id]: rec } } })
  expect((await prepare(failed)).get(card.id)).toEqual(original)
  expect(failed.runWriting?.negativePrompt).toBe('当次特殊要求')
  expect((await prepare({ ...failed, runWriting: original, runSettings: undefined })).get(card.id)).toEqual(original)
  const legacy = { ...original, negativePrompt: '当次特殊要求' }
  expect((await prepare({ ...failed, runWriting: legacy })).get(card.id)).toEqual(expect.objectContaining({ prompt: '蓝色车票' }))
  expect((await prepare({ ...failed, runWriting: legacy })).get(card.id)?.negativePrompt).toBeUndefined()
  expect(requestSkillWorkDraft).not.toHaveBeenCalled()
})

it('重试时输入、Skill ID、Skill 文件或任务类型变化都会排除旧写词', async () => {
  api.bindWritingSkill.mockResolvedValue({ name: '导演', description: '', id: 'writing-bound:' + 'd'.repeat(64), fingerprint: 'd'.repeat(64) })
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: card.id, prompt: '初稿' }] }))
  const runWriting = (await prepareDramaImageWriting(input)).get(card.id)!
  vi.mocked(requestSkillWorkDraft).mockClear()
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: card.id, prompt: '重写' }] }))
  const record: DramaGenerationRecord = { status: 'failed', history: [], runWriting }
  const retry = { ...input, doc: { ...doc, generation: { [card.id]: record } } }
  await prepareDramaImageWriting({ ...retry, assets: [{ ...card, variant: '夜景' }] })
  await prepareDramaImageWriting({ ...retry, promptSkillId: 'local:other' })
  await prepareDramaImageWriting({ ...retry, doc: { ...doc, generation: { [card.id]: { ...record, runTurnaroundSource: 'portrait' } } } })
  api.bindWritingSkill.mockResolvedValue({ name: '导演', description: '', id: 'writing-bound:' + 'e'.repeat(64), fingerprint: 'e'.repeat(64) })
  await prepareDramaImageWriting(retry)
  expect(requestSkillWorkDraft).toHaveBeenCalledTimes(4)
})

it('传递目标图片模型、写词执行选择和 Skill 资料，允许原生内联语法并保留换行', async () => {
  const rules = '用法语写一行正文，第二行以 --sans 表达排除项。'
  api.bindWritingSkill.mockResolvedValue({ name: '演示', description: '', id: 'writing-bound:' + 'f'.repeat(64), fingerprint: 'f'.repeat(64) })
  const prompt = 'Une place déserte.\n--sans passants'
  const row = JSON.stringify({ assets: [{ id: card.id, prompt }] })
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(row)
  const imageTarget = { vendor: 'image-api', modelKey: 'image-1', parameters: { ratio: '16:9' } }
  const writingExecution = { kind: 'native' as const, agent: 'codex' as const, model: 'text-1' }
  const original = (await prepareDramaImageWriting({ ...input, imageTarget, writingExecution })).get(card.id)!
  expect(original).toMatchObject({ prompt })
  expect(original.negativePrompt).toBeUndefined()
  const send = vi.mocked(requestSkillWorkDraft)
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ writingSkillName: '演示', execution: writingExecution }))
  expect(send.mock.calls[0][0].prompt).not.toContain(rules)
  for (const expected of ['image-api', 'image-1', '16:9']) expect(send.mock.calls[0][0].prompt).toContain(expected)
  expect(send.mock.calls[0][0].prompt).toContain('按所选 Skill 交付')
  expect(send.mock.calls[0][0].prompt).not.toMatch(/negativePrompt|negativeRuleQuote|separateNegative|负向|负面提示词|NEGATIVE PROMPT|排除清单/)
  send.mockClear()
  const retry = { ...input, imageTarget, writingExecution, doc: { ...doc, generation: {
    [card.id]: { status: 'failed' as const, history: [], runWriting: original } } } }
  expect((await prepareDramaImageWriting(retry)).get(card.id)).toEqual(original)
  expect(send).not.toHaveBeenCalled()
  await prepareDramaImageWriting({ ...retry, imageTarget: { ...imageTarget, modelKey: 'image-2' } })
  await prepareDramaImageWriting({ ...retry, writingExecution: { ...writingExecution, model: 'text-2' } })
  expect(send).toHaveBeenCalledTimes(2)
})

it('有参考图时完整保留 Skill 的结构化成品格式，参考图编辑摘要不重复拼入请求', async () => {
  const variant = { ...card, dependencies: [{ sourceId: 'blue', sourceName: '车票', editPrompt: '旧写法' }] }
  api.bindWritingSkill.mockResolvedValue({ name: 'JSON 写词', description: '', id: 'writing-bound:' + '1'.repeat(64), fingerprint: '1'.repeat(64) })
  const prompt = '  {"item": "ticket",\n    "material": "paper", "reference": 1}\n'
  vi.mocked(requestSkillWorkDraft).mockResolvedValue(JSON.stringify({ assets: [{ id: card.id, prompt, editPrompt: '沿用票面' }] }))
  const writing = (await prepareDramaImageWriting({ ...input, assets: [variant], imageTarget: { modelKey: 'image-1' } })).get(card.id)
  expect(writing?.prompt).toBe(prompt)
})

it('用户选择独立写词 API 时只向该 API 发资料和附件', async () => {
  const attachments = [{ id: 'skill-resource-1', kind: 'image', fileName: '参考.png' }]
  api.bindWritingSkill.mockResolvedValue({ name: '人像', description: '', id: 'writing-bound:' + 'c'.repeat(64), fingerprint: 'c'.repeat(64) })
  api.listExecutionApis.mockResolvedValue([{ id: 'owner-api', available: true, source: 'role' }])
  api.readWritingSkillFile.mockResolvedValueOnce({ path: 'SKILL.md', text: '用简短中文写词，请参考 参考.png' })
    .mockResolvedValueOnce({ path: '参考.png', attachment: attachments[0] })
  api.writeWithApi.mockResolvedValueOnce(JSON.stringify({ readSkillFile: '参考.png' }))
    .mockResolvedValueOnce(JSON.stringify({ assets: [{ id: card.id, prompt: '光影柔和。' }] }))
  const writingExecution = { kind: 'api' as const, id: 'owner-api', label: '角色自配 API' }
  expect((await prepareDramaImageWriting({ ...input, writingExecution })).get(card.id)?.prompt).toBe('光影柔和。')
  expect(api.writeWithApi).toHaveBeenNthCalledWith(1, 'p', expect.any(String), 'owner-api', expect.stringContaining('用简短中文写词'), undefined)
  expect(api.writeWithApi).toHaveBeenNthCalledWith(2, 'p', expect.any(String), 'owner-api', expect.stringContaining('图像附件'), attachments)
  expect(requestSkillWorkDraft).not.toHaveBeenCalled()
})
