import { beforeEach, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { promptReceiptInput } from '../../../../electron/shared/drama/promptReceipt'
import { promptReviewBasis } from '../../../../electron/shared/drama/assetPromptReview'
import { sanitizeCanvasChatActivities } from '../../../../electron/shared/canvasChat'
import { ASSET_PROMPT_REWRITE_TOOL } from '../../../../electron/shared/assetPromptRewriteTool'
import type { TaskInput } from './canvasTaskHistory'
import { previousPromptSave, promptReceiptRecall } from './promptReceiptRecall'
import { conversationScope } from './canvasConversationScope'

const read = vi.hoisted(() => vi.fn())
const preview = vi.hoisted(() => vi.fn())
vi.mock('../../dramaAssets/persistence', () => ({ loadDramaLibrary: read }))
vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: { readWritingPreview: preview } }) }))

const saved = ['7岁', '18岁', '17岁'].map((variant, i) => ({
  asset: { id: 'card-' + i, name: '卡尔文' + i, canonicalName: '卡尔文（' + variant + '）', variant, subjectId: 'lead',
    category: 'character', prompt: 'Original card · ' + i, sourcePrompt: 'Original card · ' + i, dependencies: [] },
  prompt: 'Film still · ' + variant + '\n\nA complete description.',
  editPrompt: 'Image 1 · ' + variant,
}))
const promptReceipts = saved.map(({ asset, prompt, editPrompt }) => ({ assetId: asset.id,
  fingerprint: createHash('sha256').update(JSON.stringify(promptReceiptInput('p', asset.id, prompt, editPrompt))).digest('hex') }))
const activity = { id: 'save', toolName: ASSET_PROMPT_REWRITE_TOOL, label: '保存', status: 'done', promptPreview: true, promptReceipts }
const input: TaskInput = {
  text: '18岁的那个提示词，还有7岁的那个提示词，你是咋写的呀？你发给我看看', canvasId: 'a', projectId: 'p',
  nodes: [], selected: [], history: [
    { id: 'u', role: 'user', content: '用我给的模板来写', canvasRequest: { canvasId: 'a' } },
    { id: 'a', role: 'assistant', content: '已写好。', status: 'done', canvasActivity: sanitizeCanvasChatActivities([activity]) },
  ],
}
const run = (value = input) => promptReceiptRecall(value)?.({ cancelled: () => false, report: vi.fn(), remember: vi.fn() })
beforeEach(async () => {
  read.mockResolvedValue({ document: { library: { title: '项目', assets: saved.map(row => row.asset) } } })
  preview.mockResolvedValue({ value: { basis: await promptReviewBasis('项目', ''), changed: saved, accepted: [],
    wanted: saved.map(row => row.asset.id), writing: { profile: { mode: 'external', source: '用户自定义模板' } } } })
})

it('returns the actual two candidate versions for a scoped follow-up, including the separate reference edit', async () => {
  expect(conversationScope({ ...input, fresh: false, hasSelection: false, previousCanvasId: null })).toEqual({})
  const answer = await run()
  expect(answer).toContain('用户自定义模板')
  expect(answer).toContain(saved[0].prompt)
  expect(answer).toContain(saved[1].prompt)
  expect(answer).toContain(saved[1].editPrompt)
  expect(answer).not.toContain(saved[2].prompt)
  expect(answer).not.toContain('Original card')
  expect(answer).toContain('panel=rewrite')
})

it('understands a short follow-up without requiring the user to repeat the word prompt', async () => {
  const answer = await run({ ...input, text: '你给我写的什么样？' })
  for (const change of saved) expect(answer).toContain(change.prompt)
})

it('recognizes an adopted prompt but refuses to quote a new version as the earlier prompt', async () => {
  preview.mockResolvedValue({ value: null })
  read.mockResolvedValue({ document: { library: { title: '项目', assets: saved.map(({ asset, prompt, editPrompt }, i) =>
    ({ ...asset, prompt: i ? 'Different text' : prompt, dependencies: [{ editPrompt }] })) } } })
  const answer = await run()
  expect(answer).toContain(saved[0].prompt)
  expect(answer).toContain('资产卡 · 已保存')
  expect(answer).not.toContain('panel=rewrite')
  expect(answer).toContain('无法核实')
  expect(answer).not.toContain('Different text')
  expect(await run({ ...input, projectId: 'other' })).toContain('没有找到')
})

it('requires a real same-canvas receipt and preserves independent, revision and media requests', () => {
  expect(previousPromptSave({ ...input, canvasId: 'other' })).toBeUndefined()
  expect(previousPromptSave({ ...input, history: [input.history[0], { ...input.history[1], canvasActivity: [] }] })).toBeUndefined()
  expect(promptReceiptRecall({ ...input, fresh: true })).toBeUndefined()
  for (const text of ['之前的提示词修改一下发给我', '帮我写一个提示词看看', '我想看看视频节点的提示词', '请用之前的提示词出图给我看看']) {
    expect(promptReceiptRecall({ ...input, text })).toBeUndefined()
  }
  expect(sanitizeCanvasChatActivities([{ ...activity, status: 'error' }])[0].promptReceipts).toBeUndefined()
  expect(sanitizeCanvasChatActivities([{ ...activity, promptReceipts: [{ assetId: 'a', fingerprint: 'invalid' }] }])[0].promptReceipts).toBeUndefined()
})
