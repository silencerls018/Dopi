import { beforeEach, expect, it, vi } from 'vitest'
import { showOutfitSlot } from '../../../electron/shared/drama/outfitSlot'
import { isDramaAssetWritingTurn } from '../../../electron/shared/dramaSkill'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'
import { breakdownOutfitSuggestions, requestOutfitRecommendations, type OutfitAdvisor } from './outfitRecommendations'

const mocks = vi.hoisted(() => ({
  native: vi.fn(), models: vi.fn(), hermes: vi.fn(), grant: vi.fn(), catalog: vi.fn(),
  api: { listExecutionApis: vi.fn(), writeWithApi: vi.fn(), cancelWritingApi: vi.fn() },
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: mocks.api }) }))
vi.mock('../generationCanvas/agent/nativeCanvasClient', () => ({ sendNativeCanvasMessage: mocks.native, listNativeCanvasModels: mocks.models }))
vi.mock('../ai/workbenchAgentRunner', () => ({ runWorkbenchAgent: mocks.hermes }))
vi.mock('../api/taskApi', () => ({ mintSpendGrant: mocks.grant }))
vi.mock('../generationCanvas/runner/catalogTaskActions', () => ({ runCatalogGenerationTask: mocks.catalog }))

const advisor: OutfitAdvisor = {
  projectId: 'p', canvasId: 'c', preferences: { mode: 'native', agent: 'codex', modelsByAgent: {}, effortsByAgent: {}, contextsByAgent: {} },
  execution: { kind: 'native', agent: 'codex', model: 'writer-1', reasoningEffort: 'medium' },
}
const asset: DramaAsset = {
  id: 'a', name: '林岚（晚宴）', canonicalName: '林岚（晚宴）', category: 'character', variant: '晚宴礼服',
  subject: '林岚', subjectId: 'role:LIN', sourceName: '', sourcePrompt: '旧词不发送', prompt: '旧词不发送',
  scope: '1-1', isLead: true, archived: false, states: [], dependencies: [],
  usages: [{ roleKey: 'LIN', roleName: '林岚', sceneId: '1-1', sceneName: '宴会厅', fit: '戴珍珠耳环',
    state: '有｜参加晚宴', fragment: '林岚在门口迎宾', quote: '无关对白' }],
}
const owner = { ...asset, id: 'b', subject: '伊森·科尔', subjectId: 'role:E', name: '伊森', usages: [] }
const roles = [
  { key: 'LIN', name: '林岚', occupation: '策展人', intro: '林岚负责艺术节开幕式' },
  { key: 'E', name: '伊森', occupation: '机械师助手', intro: '来自北部小镇' },
]
function documentWithRoles(entries = roles): LibraryDocument {
  return { version: 1, layout: {}, generation: {}, library: { version: 1, title: '晚宴', assets: [asset, owner], scenes: [] },
    skillSource: { skillId: '', version: '', sha256: '', promptSource: '', raw: { roles: entries }, script: '完整剧本', sourceChecked: false, html: '' } }
}
const items = ['米白色亚麻连衣裙', '烟灰色西装套裙', '墨绿色丝绒长裙']
const reply = { text: JSON.stringify({ outfits: items }) }
function request(execution = advisor.execution, signal = new AbortController().signal, doc = documentWithRoles()) {
  return requestOutfitRecommendations({ ...advisor, execution }, asset, [asset, owner], showOutfitSlot('穿高跟鞋。'), signal, doc)
}

beforeEach(() => vi.resetAllMocks())

it('仅拆资产时从该角色的独立档案读取职业，采用备选无需再次调用写词助手', async () => {
  const doc = documentWithRoles()
  delete doc.skillSource
  doc.library.cast = roles.map(role => ({ ...role, type: '配角' }))
  const look = { ...asset, dependencies: [{ sourceName: '原型', sourceId: 'base', editPrompt: '' }], outfitSuggestions: items }
  expect(breakdownOutfitSuggestions(look, doc)).toEqual(items)
  expect(breakdownOutfitSuggestions({ ...look, outfitSuggestions: ['之前的长裙', items[0], '林岚的衬衫'] }, doc)).toEqual([])
  expect(mocks.native).not.toHaveBeenCalled()
  mocks.native.mockResolvedValue(reply)
  await request(advisor.execution, undefined, doc)
  const message = mocks.native.mock.calls[0][0].message
  expect(message).toContain('策展人')
  expect(message).toContain('负责艺术节开幕式')
  expect(message).not.toMatch(/机械师助手|北部小镇|林岚/u)
})

it('依据不足也允许推测，未确认的信息不进入剧情或衣着描述', async () => {
  const sparse = { ...asset, variant: '', usages: [], prompt: '', sourcePrompt: '' }
  mocks.native.mockResolvedValue(reply)
  const choices = await requestOutfitRecommendations(advisor, sparse, [sparse], showOutfitSlot(''), new AbortController().signal)
  expect(choices).toEqual(items)
  expect(sparse.prompt).toBe('')
  const brief = mocks.native.mock.calls[0][0].message
  expect(brief).toContain('允许合理推测')
  expect(brief).toContain('地点不等于职业')
  expect(JSON.parse(brief.split('\n').at(-1))).toEqual({ scenes: [], details: '', look: '' })
})

it('当前 Codex 写词模型仅收到必要文字和当前穿搭要求，使用独立的临时任务', async () => {
  mocks.native.mockResolvedValue(reply)
  const original = structuredClone(asset)
  expect(await request()).toEqual(items)
  expect(mocks.native).toHaveBeenCalledTimes(1)
  const sent = mocks.native.mock.calls[0][0]
  expect(sent).toMatchObject({ projectId: 'p', canvasId: 'c', agent: 'codex', model: 'writer-1', reasoningEffort: 'medium', skillIds: [] })
  expect(isDramaAssetWritingTurn({ threadId: sent.threadId, skills: sent.skillIds })).toBe(true)
  expect(sent.attachments).toBeUndefined()
  for (const detail of ['宴会厅', '参加晚宴', '在门口迎宾', '珍珠耳环', '高跟鞋', '策展人', '艺术节开幕式']) {
    expect(sent.message).toContain(detail)
  }
  expect(sent.message).not.toMatch(/旧词不发送|无关对白|完整剧本|请补充服装|林岚|伊森|北部小镇|机械师助手/u)
  expect(mocks.grant).not.toHaveBeenCalled()
  expect(asset).toEqual(original)
})

it('同一角色键匹配多个档案时只采用本场线索，不拼接不同职业和简介', async () => {
  mocks.native.mockResolvedValue(reply)
  await request(advisor.execution, undefined, documentWithRoles([...roles, { ...roles[1], key: 'LIN' }]))
  const sent = mocks.native.mock.calls[0][0]
  expect(sent.message).toContain('在门口迎宾')
  expect(sent.message).not.toMatch(/策展人|艺术节开幕式|北部小镇|机械师助手/u)
})

it('身份冲突未解决时不发起推荐', async () => {
  const pending = { ...asset, identityReview: { candidateIds: ['a', 'b'], reason: '同名', originalName: '林岚' } }
  await expect(requestOutfitRecommendations(advisor, pending, [pending], '', new AbortController().signal)).rejects.toThrow('角色')
  expect(mocks.native).not.toHaveBeenCalled()
})

it('不采用姓名、待补项、动作、重复款式或鞋子，最多给出四个衣物短语', async () => {
  const dirty = ['伊森的工装衬衫', '换上红裙', '「请补充服装」', '上一场的裙子', '高跟鞋', '白色。短裙',
    { text: items[1] }, items[0], ...items, '深红色晚礼服', '浅绿色长裙']
  mocks.native.mockResolvedValue({ text: '\x60\x60\x60json\n' + JSON.stringify({ outfits: dirty }) + '\n\x60\x60\x60' })
  expect(await request()).toEqual([...items, '深红色晚礼服'])
})

it.each(['', '回复不完整', '{"outfits":["待定","穿上衬衫"]}', '{"outfits":["丝绒长裙","丝绒长裙"]}'])(
  '无效建议不会补编款式或偷偷重试 %s', async text => {
    mocks.native.mockResolvedValue({ text })
    await expect(request()).rejects.toThrow()
    expect(mocks.native).toHaveBeenCalledTimes(1)
  },
)

it('使用指定 Hermes 写词模型且不绑定 Skill', async () => {
  mocks.hermes.mockResolvedValue(reply)
  const model = { vendorKey: 'vendor', modelKey: 'text' }
  expect(await request({ kind: 'hermes', model })).toEqual(items)
  expect(mocks.hermes.mock.calls[0][0]).toMatchObject({ canvasTextApi: model, canvasSkillId: undefined, attachments: undefined })
  expect(mocks.native).not.toHaveBeenCalled()
})

it('豆包账号不明时不发送，已验证后把账号校验交给运行时', async () => {
  const choice = { kind: 'native' as const, agent: 'doubao' as const, model: 'test' }
  mocks.models.mockResolvedValueOnce({ loggedIn: false })
  await expect(request(choice)).rejects.toThrow('豆包')
  expect(mocks.native).not.toHaveBeenCalled()
  const accountKey = 'a'.repeat(64)
  mocks.models.mockResolvedValueOnce({ loggedIn: true, installed: true, accountKey, models: [{ id: 'test' }] })
  mocks.native.mockResolvedValue(reply)
  expect(await request(choice)).toEqual(items)
  expect(mocks.native.mock.calls[0][0].expectedDoubaoAccount).toBe(accountKey)
})

const apiChoice = { kind: 'api' as const, id: 'test-api', label: '写词 API' }

it('模型目录只授权一个文本任务，不附加画布图片', async () => {
  mocks.api.listExecutionApis.mockResolvedValue([{ ...apiChoice, source: 'catalog', available: true, vendorKey: 'v', modelKey: 'm' }])
  mocks.grant.mockResolvedValue('grant')
  mocks.catalog.mockResolvedValue(reply)
  expect(await request(apiChoice)).toEqual(items)
  expect(mocks.grant).toHaveBeenCalledTimes(1)
  const [node, options] = mocks.catalog.mock.calls[0]
  expect(mocks.grant).toHaveBeenCalledWith([node.id])
  expect(node).toMatchObject({ kind: 'text', meta: { modelVendor: 'v', modelKey: 'm' } })
  expect(options).toMatchObject({ grantId: 'grant', preservePrompt: true, references: { referenceImages: [] } })
  expect(mocks.native).not.toHaveBeenCalled()
})

it('所选接口已失效时不得改走其他模型', async () => {
  mocks.api.listExecutionApis.mockResolvedValue([{ ...apiChoice, available: false, reason: '连接失效' }])
  await expect(request(apiChoice)).rejects.toThrow('连接失效')
  expect(mocks.native).not.toHaveBeenCalled()
  expect(mocks.api.writeWithApi).not.toHaveBeenCalled()
})

it('授权期间取消不会发送模型目录任务', async () => {
  const controller = new AbortController()
  mocks.api.listExecutionApis.mockResolvedValue([{ ...apiChoice, source: 'catalog', available: true, vendorKey: 'v', modelKey: 'm' }])
  mocks.grant.mockImplementation(async () => { controller.abort(); return 'grant' })
  await expect(request(apiChoice, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(mocks.catalog).not.toHaveBeenCalled()
})

it('独立 API 的取消只针对本次请求，晚到的结果作废', async () => {
  const controller = new AbortController()
  mocks.api.listExecutionApis.mockResolvedValue([{ ...apiChoice, source: 'role', available: true }])
  mocks.api.cancelWritingApi.mockResolvedValue(undefined)
  mocks.api.writeWithApi.mockImplementation(async () => { controller.abort(); return reply.text })
  await expect(request(apiChoice, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  const [project, id, selected, , images] = mocks.api.writeWithApi.mock.calls[0]
  expect([project, selected, images]).toEqual(['p', apiChoice.id, undefined])
  expect(mocks.api.cancelWritingApi).toHaveBeenCalledWith('p', id)
})

it('已取消的任务不发现接口也不请求模型', async () => {
  const signal = AbortSignal.abort()
  await expect(request(apiChoice, signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(mocks.api.listExecutionApis).not.toHaveBeenCalled()
  expect(mocks.native).not.toHaveBeenCalled()
})
