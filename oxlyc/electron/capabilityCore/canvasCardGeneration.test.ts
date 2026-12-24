import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { __resetSpendGrantsForTests, assertAndConsumeSpendGrant } from '../spendGrant'
import { NATIVE_CANVAS_AGENTS } from '../shared/nativeCanvas'
import { writeDramaDocument } from '../dramaAssets/libraryStore'
import { createMediaKey, indexMedia, resolveMediaPath } from '../assets/managedMedia'
import { buildOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { invokeProjectDrama } from './dramaProjectBridge'
import type { CanvasAssistantAttachment } from '../shared/canvasAttachments'
import type { CanvasChatActivity } from '../shared/canvasChat'
import { addNodes, emptyCanvasSnapshot, type CanvasSnapshot } from './canvasGraph'
import { assertCanvasAssistantAction, beginCanvasAssistantTurn, observeCanvasAssistantCall, resolveCanvasRequest, scopedCanvasParams } from './canvasAssistantScope'
import type { RunTaskFn } from './core'
import type { ProjectGateway } from './gateway'
import { dispatch } from './dispatcher'

let root = ''
vi.mock('../projects/repository', () => ({
  projectDirById: () => root, readProject: () => null, resolveProjectRelativePath: (_project: string, relative: string) => resolveMediaPath(root, relative),
}))
vi.mock('./availableModels', () => ({ listAvailableModels: () => [
  { vendor: 'doubao-native-image', modelKey: 'edit', label: '豆包', kind: 'image', imageTaskKinds: ['text_to_image', 'image_edit'] },
  { vendor: 'doubao-native-image', modelKey: 'text', label: '文生图', kind: 'image', imageTaskKinds: ['text_to_image'] },
  { vendor: 'other', modelKey: 'edit', label: '其他', kind: 'image', imageTaskKinds: ['image_edit'] },
] }))

const message = '我想把资产库里的邀请函道具改成这个形状。也就是说，你把必要的提示词帮我以图生图的形式填写到下面，用这张图做底图，然后用豆包给我重新生成一个'
const scope = { projectId: 'drama', canvasId: 's1', threadId: 'chat' }
const image: CanvasAssistantAttachment = { id: 'base', kind: 'image', fileName: 'base.webp', contentType: 'image/webp',
  url: 'oxlyc-local://asset/drama/assets/imported/base.webp', source: { projectId: 'drama', canvasId: 's1', nodeId: 'origin' } }
const output = 'oxlyc-local://asset/drama/assets/generated/candidate.png'
const card = { status: 'card_ready', version: 'v1', assetId: 'invitation', name: '烫金慈善晚宴邀请函', prompt: '' }
const input = { prompt: '参考底图的形状，保留烫金字体。', vendor: 'doubao-native-image', modelKey: 'edit', intent: 'image' }
const originalFile = () => path.join(root, 'assets', 'imported', image.fileName)
let release: (() => void) | undefined

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-card-generation-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(root, 'settings'))
  const asset = { id: card.assetId, category: 'prop', name: card.name, canonicalName: card.name, sourceName: card.name, prompt: '',
    subject: card.name, subjectId: card.assetId, variant: '', scope: '', isLead: false, archived: false, usages: [], dependencies: [], states: [] }
  writeDramaDocument(root, scope.projectId, 0, { version: 1, layout: {}, generation: {},
    library: { version: 1, title: '第一集', assets: [asset], scenes: [] } })
  fs.mkdirSync(path.dirname(originalFile()), { recursive: true })
  fs.writeFileSync(originalFile(), Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'))
})
afterEach(() => {
  release?.()
  vi.unstubAllEnvs()
  __resetSpendGrantsForTests()
  fs.rmSync(root, { recursive: true, force: true })
})

function fixture(request = message, attachments = [image], agent = 'workbuddy', feedback: 'cardGenerate' | 'cardDraft' = 'cardGenerate') {
  const activities: CanvasChatActivity[] = []
  const before = addNodes(emptyCanvasSnapshot(), [{ kind: 'image', title: '原图' }]).snapshot
  before.nodes[0].id = 'origin'
  let snapshot: CanvasSnapshot = { ...before, capabilityCanvasId: scope.canvasId }
  release = beginCanvasAssistantTurn({ ...scope, agent, message: request, attachments, assetFeedback: feedback,
    assetFeedbackCardId: card.assetId }, activity => activities.push(activity))
  const gateway: ProjectGateway = {
    readDoc: async () => structuredClone(snapshot),
    apply: vi.fn(async next => { snapshot = structuredClone(next) }),
    confirmSpend: async () => null, confirmPlan: async () => false,
  }
  const runTask = vi.fn<RunTaskFn>(async ({ request }) => {
    const { extras } = request as { extras: { nodeId: string; grantId: string } }
    expect(activities.some(event => event.kind === 'notice' && event.toolName === 'oxlyc_generate')).toBe(true)
    assertAndConsumeSpendGrant(extras.grantId, extras.nodeId)
    return { status: 'succeeded', assets: [{ type: 'image', url: output }] }
  })
  const params = (method: string, args: Record<string, unknown>) => scopedCanvasParams(scope, method, { ...args, canvasIntentCheck: true })
  const read = async (response?: unknown) => {
    const method = 'drama.rewritePrompts'
    const query = params(method, { action: 'read_card', assetId: card.assetId })
    assertCanvasAssistantAction(query, method)
    return observeCanvasAssistantCall(scope, method, query, async () => response ?? invokeProjectDrama(scope.projectId, method, query, true))
  }
  const review = (effects = ['generate']) => resolveCanvasRequest(params('canvas.resolveRequest', {
    userQuote: request, target: card.name, effects,
  }))
  const send = (patch = {}) => {
    const args = params('generate', { ...input, ...patch })
    return observeCanvasAssistantCall(scope, 'generate', args, () => dispatch('generate', args, { makeGateway: () => gateway, runTask }))
  }
  return { activities, before, gateway, runTask, read, params, review, send, state: () => snapshot }
}

it.each([...NATIVE_CANVAS_AGENTS, 'hermes'])('scopes a %s card edit to one verified base image and a new node', async agent => {
  const f = fixture(message, [image], agent)
  expect(await f.read()).toMatchObject({ status: 'card_ready', assetId: card.assetId, name: card.name, prompt: '' })
  f.review()
  await expect(f.send()).resolves.toMatchObject({ status: 'succeeded', targetCanvasId: scope.canvasId })
  const [source, created] = f.state().nodes
  expect(source).toEqual(f.before.nodes[0])
  expect(f.state().edges).toEqual([])
  expect(created).toMatchObject({ title: card.name, kind: 'image', prompt: input.prompt, references: [image.url], result: { url: output } })
  expect(f.activities.at(-1)).toMatchObject({ toolName: 'oxlyc_generate', status: 'done',
    references: [{ kind: 'node', projectId: scope.projectId, canvasId: scope.canvasId, id: created.id }] })
  expect(f.activities.at(-1)?.kind).not.toBe('notice')
  expect(f.runTask).toHaveBeenCalledWith({ vendor: input.vendor, request: expect.objectContaining({ kind: 'image_edit', prompt: input.prompt,
    extras: expect.objectContaining({ modelKey: input.modelKey, referenceImages: [image.url], count: 1 }) }) })
  await expect(f.send()).rejects.toThrow('重复')
  expect(f.runTask).toHaveBeenCalledTimes(1)
})

it('requires the actual selected card receipt and the reviewed generate effect', async () => {
  const f = fixture()
  await expect(f.send()).rejects.toThrow('read_card')
  await f.read({ ...card, assetId: 'other' })
  await expect(f.send()).rejects.toThrow('read_card')
  await f.read()
  await expect(f.send()).rejects.toMatchObject({ reason: 'review_required' })
  f.review(['generate', 'edit'])
  await expect(f.send()).rejects.toThrow('仅生成')
  for (const [method, args] of [
    ['drama.rewritePrompts', { action: 'read_card', assetId: 'other' }],
    ['drama.rewritePrompts', { action: 'update_card', assetId: card.assetId, version: card.version }],
    ['canvas.addNodes', {}], ['canvas.connect', {}], ['canvas.edit', {}], ['canvas.setPrompt', {}],
  ] as const) expect(() => assertCanvasAssistantAction(f.params(method, args), method)).toThrow()
  expect(f.gateway.apply).not.toHaveBeenCalled()
  expect(f.runTask).not.toHaveBeenCalled()
})

it('prevents destination, media, model and count substitutions before creating a node or a spend notice', async () => {
  const f = fixture()
  await f.read()
  f.review()
  for (const patch of [{ vendor: 'other' }, { modelKey: 'text' }, { modelKey: 'missing' }, { references: [image.url] },
    { intent: 'video' }, { nodeId: 'origin' }, { replaceExisting: true }, { assetReference: {} }, { targetCanvasId: 'elsewhere' },
    { params: { count: 2 } }, { params: { referenceImages: [output] } }, { kind: 'text_to_image' }, { prompt: '' }])
    await expect(f.send(patch)).rejects.toThrow()
  fs.writeFileSync(originalFile(), 'invalid image')
  await expect(f.send()).rejects.toThrow('参考图')
  fs.unlinkSync(originalFile())
  await expect(f.send()).rejects.toThrow('底图')
  expect(f.activities.some(activity => activity.kind === 'notice')).toBe(false)
  expect(f.gateway.apply).not.toHaveBeenCalled()
  expect(f.runTask).not.toHaveBeenCalled()
})

it.each([
  { request: message + '，先不要出图' }, { request: '帮我修改资产卡的提示词' },
  { files: [] }, { files: [image, { ...image, id: 'other' }] },
  { files: [{ ...image, url: image.url.replace('drama', 'another') }] },
  { files: [{ ...image, source: { ...image.source!, canvasId: 'elsewhere' } }] },
  { feedback: 'cardDraft' as const },
])('refuses an unapproved or ambiguous request %#', async ({ request, files, feedback }) => {
  const f = fixture(request, files, 'workbuddy', feedback)
  await f.read()
  f.review()
  await expect(f.send()).rejects.toThrow()
  expect(f.runTask).not.toHaveBeenCalled()
  expect(f.gateway.apply).not.toHaveBeenCalled()
})

it('never submits parallel duplicate calls even before the first provider result arrives', async () => {
  const f = fixture()
  await f.read()
  f.review()
  const result = await Promise.allSettled([f.send(), f.send({ prompt: '改一版' })])
  expect(result.map(r => r.status)).toEqual(['fulfilled', 'rejected'])
  expect(f.runTask).toHaveBeenCalledTimes(1)
})

it('refuses a success receipt for a delivery that cannot be verified on the canvas', async () => {
  const f = fixture()
  await f.read()
  f.review()
  f.gateway.deliverGeneration = async delivery => ({ nodeIds: [delivery.nodeId], resultIds: delivery.results.map(r => r.id) })
  await expect(f.send()).rejects.toThrow('未能核对')
  expect(f.activities.at(-1)).toMatchObject({ toolName: 'oxlyc_generate', status: 'error' })
  await expect(f.send()).rejects.toThrow('重复')
  expect(f.runTask).toHaveBeenCalledTimes(1)
})

it('cannot revive a stopped turn after asynchronous image checks', async () => {
  const f = fixture()
  await f.read()
  f.review()
  const pending = f.send()
  release?.()
  await expect(pending).rejects.toThrow('过期')
  expect(f.runTask).not.toHaveBeenCalled()
  expect(f.gateway.apply).not.toHaveBeenCalled()
})

it.each(['素材/道具', '成果/第一场/图片'])('resolves a node attachment with unknown size through the live media index in %s', async folder => {
  const mediaKey = createMediaKey(originalFile())
  const url = buildOxlycLocalAssetUrl(scope.projectId, mediaKey)
  expect(url).toContain('/.oxlyc/media/')
  const target = path.join(root, folder, '邀请函.webp')
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.renameSync(originalFile(), target)
  indexMedia(root, mediaKey, target)
  const f = fixture(message, [{ ...image, url, sizeBytes: 0 }])
  await f.read()
  f.review()
  // A file with the same name but a different identity must not be uploaded.
  fs.writeFileSync(target + '.meta', JSON.stringify({ kind: 'image', mediaKey: createMediaKey(target) }))
  await expect(f.send()).rejects.toThrow('丢失')
  expect(f.runTask).not.toHaveBeenCalled()
  fs.writeFileSync(target + '.meta', JSON.stringify({ kind: 'image', mediaKey }))
  await expect(f.send()).resolves.toMatchObject({ status: 'succeeded' })
  expect(f.state().nodes[1].references).toEqual([url])
  expect(f.runTask).toHaveBeenCalledWith({ vendor: input.vendor, request: expect.objectContaining({ kind: 'image_edit',
    extras: expect.objectContaining({ referenceImages: [url] }) }) })
})
