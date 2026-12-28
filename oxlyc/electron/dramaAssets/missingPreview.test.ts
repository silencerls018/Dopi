import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { readDramaLibraryLink, dramaMissingPreviewLink, dramaPromptPreviewLink } from '../shared/dramaAnalysisTool'
import { missingPreview } from './missingPreview'
import { readDramaDocument, writeDramaDocument } from './libraryStore'
import { missingImageScope } from '../shared/drama/missingImages'
import { canvasChatReceipt } from '../capabilityCore/canvasChatReceipts'
import { sanitizeCanvasChatActivities } from '../shared/canvasChat'
import { assertReviewedCanvasAction } from '../shared/canvasRequestIntent'
import { CanvasCallGuard } from '../ai/nativeCanvas/canvasCallGuard'
import { CanvasOperations } from '../ai/directCanvas/operations'
import type { DramaAsset } from '../shared/drama/model'

const projectId = 'test-project'
const image = { url: 'file:test', mediaKey: 'test', projectId }
const card = (id: string): DramaAsset => ({ id, category: 'prop', name: id, canonicalName: id, sourceName: id, prompt: '', sourcePrompt: '',
  subject: id, subjectId: id, variant: '', scope: '', isLead: false, archived: false, usages: [], dependencies: [], states: [] })

it('按项目预览真正无图的资产，历史候选、已上传、暂存、定稿以及未完任务均保留', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-missing-'))
  try {
    expect(missingPreview(root, projectId).missingPreviewLink).toBeUndefined()
    const generation = {
      失败但有图: { history: [image], status: 'failed' },
      已上传: { history: [image] },
      定稿: { selected: image },
      暂用: { provisional: image },
      待下载: { pendingUrls: ['test'] },
      待接续: { status: 'running' },
      结果待查: { status: 'recoverable' },
      子任务: { variantRuns: [{ status: 'running' }] },
      仅有参考: { history: [], externalReferences: { test: image } },
      失败无图: { status: 'failed' },
    }
    const library = { assets: [
      ...[...Object.keys(generation), '排队', '缺图'].map(card),
      { ...card('身份不明'), identityReview: { reason: '核实身份', candidateIds: [], originalName: 'A' } },
      { ...card('存档'), archived: true }, { ...card('已删'), userDeleted: true as const },
      { ...card('随景制作'), propProduction: { status: 'review' as const, reason: '随景' } },
    ] }
    const doc = { library, generation, generationBatches: { b: { remaining: ['排队'] } } }
    expect(missingImageScope(doc, new Set(['缺图']), projectId).ids).toEqual(['仅有参考', '失败无图'])
    writeDramaDocument(root, projectId, 0, doc)
    const before = readDramaDocument(root, projectId)
    expect(missingPreview(root, projectId)).toMatchObject({
      missingCount: 3, preservedCount: 4, pendingCount: 5, waitingIdentityCount: 1,
      missingPreviewLink: '[预览缺图批次](' + dramaMissingPreviewLink(projectId) + ')',
    })
    expect(readDramaDocument(root, projectId)).toEqual(before)
    writeDramaDocument(root, projectId, before.revision, { library: { assets: [card('已上传')] }, generation })
    expect(missingPreview(root, projectId).missingPreviewLink).toBeUndefined()
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

it('预览入口只接受当前项目的精确链接，保留原写词入口，禁止链接直接提交', () => {
  const link = dramaMissingPreviewLink(projectId)
  expect(readDramaLibraryLink(link, projectId)).toEqual({ projectId, openMissing: true })
  expect(readDramaLibraryLink(link, 'other')).toBeNull()
  expect(readDramaLibraryLink(link + '&submit=1', projectId)).toBeNull()
  expect(readDramaLibraryLink(dramaPromptPreviewLink(projectId), projectId)).toEqual({ projectId, openRewrite: true })
})

it('补图检查是只读操作，不需要编辑权限，不会让同一请求取得发布权限', async () => {
  const params = { action: 'missing_images' }
  expect(() => assertReviewedCanvasAction(undefined, 'drama.analysis', params)).not.toThrow()
  for (const action of ['start', 'submit', 'publish']) {
    expect(() => assertReviewedCanvasAction(undefined, 'drama.analysis', { action })).toThrow()
  }
  const args = { name: 'oxlyc_drama_analysis', arguments: params }
  const operations = new CanvasOperations()
  const client = { listTools: async () => [], callTool: async () => ({
    content: [{ type: 'text', text: JSON.stringify({ missingCount: 0 }) }],
  }) }
  const guard = new CanvasCallGuard()
  for (let i = 0; i < 3; i++) {
    const call = { type: 'tool-call' as const, toolName: 'oxlyc_canvas_run', toolCallId: 'preview-' + i, args }
    await operations.handle([call], [], client, new AbortController().signal, false)
    expect((await guard.invoke(client.callTool, call.toolName, args)).isError).not.toBe(true)
  }
  expect((await guard.invoke(client.callTool, 'oxlyc_canvas_run', args)).isError).toBe(true)
})

it('真实缺图与入库回执保留可重开标记，跨项目、失败、零缺图和无链接均不产生入口', () => {
  const scope = { projectId, canvasId: 'canvas' }
  const taskId = 'f'.repeat(64)
  const result = {
    missingCount: 115, missingPreviewLink: '[预览缺图批次](' + dramaMissingPreviewLink(projectId) + ')',
    // A large result can be shortened before the model sees it. The persisted activity is independent.
    summary: '任务'.repeat(25000),
  }
  const preview = canvasChatReceipt(scope, 'drama.analysis', { action: 'missing_images' }, result)
  const published = canvasChatReceipt(scope, 'drama.analysis', { action: 'submit', taskId }, {
    ...result, taskId, status: 'published', added: 120, totalAssets: 120, alreadyPublished: false,
    openAction: { type: 'openDramaAssets', projectId, taskId },
  })
  for (const receipt of [preview, published]) {
    expect(receipt).toMatchObject({ status: 'done', dramaMissingProjectId: projectId })
    const activity = { ...receipt, id: 'step', label: '拆解', toolName: 'oxlyc_drama_analysis' }
    const restored = sanitizeCanvasChatActivities(Array.from({ length: 520 }, (_, i) => ({ ...activity, id: 'step-' + i })))
    expect(restored.at(-1)?.dramaMissingProjectId).toBe(projectId)
    expect(sanitizeCanvasChatActivities([{ ...activity, status: 'error' }])[0]?.dramaMissingProjectId).toBeUndefined()
  }
  expect(canvasChatReceipt(scope, 'drama.analysis', { action: 'submit', taskId }, {
    ...result, status: 'analysis', taskId, openAction: { type: 'openDramaAssets', projectId, taskId },
  }).dramaMissingProjectId).toBeUndefined()
  for (const override of [{ missingCount: 0 }, { missingPreviewLink: '' },
    { missingPreviewLink: '[预览缺图批次](' + dramaMissingPreviewLink('other') + ')' }]) {
    expect(canvasChatReceipt(scope, 'drama.analysis', { action: 'missing_images' }, {
      ...result, ...override,
    }).dramaMissingProjectId).toBeUndefined()
  }
})
