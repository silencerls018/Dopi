import fs from 'node:fs'
import { BrowserWindow, ipcMain } from 'electron'
import { absolutePathFromLocalAssetUrl } from '../assets/localAssetFile'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { readCatalog } from '../catalog/catalogStore'
import { renderTemplateValue } from '../ai/requestPipeline'
import { templateContext } from '../catalog/profileHttpRequest'
import { imageEditGuardError } from '../catalog/taskParams'
import { waitForNativeAccountStartup } from '../desktopStartupReadiness'
import { projectDirById } from '../projects/repository'
import {
  blockingGenerationNodeId,
  blockingReferencePlaceholder,
  type BlockingGenerationRequest,
  type BlockingGenerationSlot,
  type BlockingModelInput,
} from '../shared/blockingGeneration'
import { canvasImageReceiptId } from '../shared/canvasImageReceipt'
import type { SceneBlockingLookup } from '../shared/sceneBlocking'
import { runTaskWithIdempotency } from '../submissionLedger'
import { queryCanvasImageSubmission, recordCanvasImageSubmission } from '../tasks/canvasImageSubmissions'
import { BlockingGenerationQueue } from './generationQueue'
import { inspectSceneBlocking, saveSceneBlocking } from './store'
import { prepareCanvasSceneBlocking, prepareSceneBlocking, previewLocalBlockingDraft } from './prepare'

function projectRoot(projectId: string) {
  const root = typeof projectId === 'string' && projectDirById(projectId)
  if (!root) throw new Error('找不到本次站位图所属的项目。')
  return root
}
function bindReference(value: unknown, reference: string): unknown {
  if (value === blockingReferencePlaceholder) return reference
  if (Array.isArray(value)) return value.map((v) => bindReference(v, reference))
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bindReference(v, reference)]))
  return value
}
function modelInput(
  job: Pick<BlockingGenerationRequest, 'modelInputs'>,
  slot: BlockingGenerationSlot,
  reference?: string,
): BlockingModelInput {
  const template = job.modelInputs?.[slot]
  if (job.modelInputs && !template)
    throw new Error(
      slot === 'A'
        ? '所选模型不能从提示词生成开场图，请更换图片模型。'
        : '所选模型不能引用开场图，请更换支持参考图的图片模型。',
    )
  const extras = reference
    ? (bindReference(template?.extras || {}, reference) as Record<string, unknown>)
    : { ...template?.extras }
  return {
    ...template,
    kind: template?.kind || (reference ? 'image_edit' : 'text_to_image'),
    extras: {
      ...extras,
      n: 1,
      ...(reference && { referenceImageUrls: [reference], referenceImages: [reference] }),
    },
  }
}
const queue = new BlockingGenerationQueue(
  {
    inspect: (root, { projectId, sceneId }) => inspectSceneBlocking(root, { projectId, sceneId }),
    prepare: prepareSceneBlocking,
    save: saveSceneBlocking,
    async validate(job, slot) {
      const { findExecutableModel, findTaskMapping } = await import('../runtime')
      await waitForNativeAccountStartup(job.vendor)
      const { model } = findExecutableModel(job.vendor, job.modelKey, 'image')
      if (slot === 'A') {
        modelInput(job, slot)
        return
      }
      const request = modelInput(job, slot, blockingReferencePlaceholder)
      const mapping = findTaskMapping(job.vendor, request.kind, job.modelKey)
      const issue = imageEditGuardError(
        'image_edit',
        request,
        Boolean(model.customCall?.script || mapping),
        model.labelZh,
        model.customCall?.script ? undefined : mapping?.create.body,
      )
      if (issue) throw new Error(issue)
      // Some custom JSON channels advertise an edit mapping but their entire body
      // contains only the prompt. Validate the actual projected wire before paying for A.
      if (mapping && !model.customCall?.script && !mapping.create.process && !mapping.create.multipart) {
        const context = templateContext({ ...request, prompt: '人物站位图' }, model, '', {}, mapping.create.paramMap)
        const wire = renderTemplateValue([mapping.create.body, mapping.create.query, mapping.create.path], context)
        if (!JSON.stringify(wire).includes(blockingReferencePlaceholder))
          throw new Error('当前图片模型的请求没有传递开场参考图，请选择支持参考图的模型。')
      }
    },
    async submit(job, attempt, prompt, reference, grantId) {
      const { runTask } = await import('../runtime')
      const input = modelInput(job, attempt.slot, reference)
      const scope = {
        projectId: job.projectId,
        nodeId: blockingGenerationNodeId(job.sceneId, attempt.slot),
        nodeTitle: attempt.slot === 'A' ? '开场站位图' : '走位后站位图',
        sceneName: job.sceneId,
      }
      const payload = {
        vendor: job.vendor,
        request: {
          ...input,
          prompt,
          extras: {
            ...input.extras,
            ...scope,
            modelKey: job.modelKey,
            forceRerun: Boolean(job.replace),
            grantId,
            idempotencyKey: attempt.id,
            deferAssetLocalization: true,
          },
        },
      }
      try {
        return await runTaskWithIdempotency(payload, () => recordCanvasImageSubmission(payload, () => runTask(payload)))
      } catch (error) {
        // The durable submission receipt owns the terminal failure classification. A lost
        // response or download error must never turn into a new billable submission.
        const { fetchTaskResult } = await import('../runtime')
        const receipt = await queryCanvasImageSubmission(
          { projectId: job.projectId, nodeId: scope.nodeId, taskId: canvasImageReceiptId(attempt.id) },
          fetchTaskResult,
        ).catch(() => null)
        if (receipt) return receipt.result
        throw error
      }
    },
    async query(job, attempt) {
      const { fetchTaskResult } = await import('../runtime')
      const response = await queryCanvasImageSubmission(
        {
          projectId: job.projectId,
          taskId: canvasImageReceiptId(attempt.id),
          nodeId: blockingGenerationNodeId(job.sceneId, attempt.slot),
        },
        fetchTaskResult,
      )
      return response.result
    },
    async image(job, url) {
      if (url.startsWith('data:image/')) return url
      let local = url
      if (!local.startsWith('oxlyc-local://asset/')) {
        const { localizeTaskAsset } = await import('../runtime')
        const vendor = readCatalog().vendors.find((entry) => entry.key === job.vendor)
        local = (
          await localizeTaskAsset(
            job.projectId,
            url,
            'image',
            blockingGenerationNodeId(job.sceneId, job.slot!),
            vendor,
            job.sceneId,
            '人物站位图',
          )
        ).url
      }
      const file = absolutePathFromLocalAssetUrl(local, job.projectId)
      if (!file || fs.statSync(file).size > 32 * 1024 * 1024)
        throw new Error('本次图片未能保存到当前项目，或图片超过 32 MB。')
      const bytes = await fs.promises.readFile(file)
      return 'data:' + sniffMediaContentType(bytes.subarray(0, 64)) + ';base64,' + bytes.toString('base64')
    },
  },
  (job) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed())
        win.webContents.send('oxlyc:blocking-generation:changed', job)
    }
  },
)
export function startBlockingGeneration(input: BlockingGenerationRequest) {
  return queue.start(projectRoot(input.projectId), input)
}
export function hasActiveBlockingGeneration(root: string): boolean {
  return queue.usesProjectFolder(root)
}
export function listBlockingGeneration(projectId: string) {
  return queue.list(projectRoot(projectId), projectId)
}
export function registerBlockingGenerationIpc() {
  ipcMain.handle('oxlyc:blocking-generation:preview-local', (_e, q: {projectId: string; sceneId: string}) =>
    previewLocalBlockingDraft(projectRoot(q.projectId), q.projectId, q.sceneId))
  ipcMain.handle('oxlyc:blocking-generation:start', (_e, input: BlockingGenerationRequest) =>
    startBlockingGeneration(input),
  )
  ipcMain.handle('oxlyc:blocking-generation:list', (_e, { projectId }: { projectId: string }) =>
    listBlockingGeneration(projectId),
  )
  ipcMain.handle(
    'oxlyc:blocking-generation:recover',
    (_e, { projectId, sceneId }: { projectId: string; sceneId: string }) =>
      queue.recover(projectRoot(projectId), projectId, sceneId),
  )
  ipcMain.handle('oxlyc:blocking-generation:prepare', (_e, q: SceneBlockingLookup & { sceneId: string }) => {
    const root = projectRoot(q.projectId)
    return prepareCanvasSceneBlocking(root, q)
  })
}
