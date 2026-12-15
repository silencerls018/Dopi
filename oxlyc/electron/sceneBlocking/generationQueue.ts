import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { writeJsonFileAtomic } from '../jsonFile'
import { dramaImageKey } from '../dramaAssets/libraryStore'
import type { TaskResult } from '../runtime'
import type {
  BlockingGenerationRequest,
  BlockingGenerationJob,
  BlockingGenerationSlot,
} from '../shared/blockingGeneration'
import { isTaskQueryFailure } from '../shared/canvasImageReceipt'
import { blockingLineArtPrompt } from '../shared/blockingLineArt'
import { isLocalBlockingTemplate, mayHaveMissedLocalMovement, resolveBlockingColors, type SceneBlockingSave, type SceneBlockingSnapshot } from '../shared/sceneBlocking'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'

type Slot = BlockingGenerationSlot
const key = z.string().trim().min(1).max(350)
const slotSchema = z.enum(['A', 'B'])
const number = z.number().finite().optional()
const modelInput = z.object({
  kind: z.enum(['text_to_image', 'image_edit']),
  extras: z.record(z.unknown()),
  width: number,
  height: number,
  steps: number,
  cfgScale: number,
  seed: number,
})
const settingsSchema = z.object({
  projectId: key,
  sceneId: key,
  vendor: key,
  modelKey: key,
  slots: z.array(slotSchema).min(1).max(2).optional(),
  replace: z.object({
    slot: slotSchema, mediaKey: key,
    draft: z.object({
      revision: z.number().int().nonnegative(), prompt: z.string().trim().min(1).max(100000), description: z.string().max(16000),
      colors: z.record(key, z.string().max(40)).optional(),
    }).optional(),
  }).optional(),
  modelInputs: z.object({ A: modelInput.optional(), B: modelInput.optional() }).optional(),
})
const attemptSchema = z.object({ id: key, slot: slotSchema, signature: key, resultKey: key.optional() })
const jobSchema = settingsSchema.extend({
  status: z.enum(['queued', 'preparing', 'running', 'complete', 'failed', 'recoverable']),
  slot: slotSchema.optional(),
  error: z.string().optional(),
  attempt: attemptSchema.optional(),
  requestKey: key.optional(),
})
type Job = z.infer<typeof jobSchema>
type Attempt = z.infer<typeof attemptSchema>
type Provider = {
  prepare(root: string, projectId: string, sceneId: string): Promise<SceneBlockingSnapshot>
  inspect(root: string, job: BlockingGenerationJob): SceneBlockingSnapshot
  save(root: string, input: SceneBlockingSave, promptRoleIds?: string[]): SceneBlockingSnapshot
  validate(job: Job, slot: Slot): void | Promise<void>
  submit(
    job: Job,
    attempt: Attempt,
    prompt: string,
    reference: string | undefined,
    grantId: string,
  ): Promise<TaskResult>
  query(job: Job, attempt: Attempt): Promise<TaskResult>
  image(job: Job, url: string): Promise<string>
}
function view({ projectId, sceneId, status, slot, error }: Job): BlockingGenerationJob {
  return { projectId, sceneId, status, ...(slot && { slot }), ...(error && { error }) }
}
const dir = '.oxlyc/scene-blocking-tasks'
function jobPath(root: string, sceneId: string) {
  return resolveWorkspaceRelativePath(root, dir + '/' + createHash('sha256').update(sceneId).digest('hex') + '.json')
}
function readJob(file: string, projectId: string, sceneId?: string): Job {
  const job = jobSchema.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
  if (job.projectId !== projectId || (sceneId && sceneId !== job.sceneId))
    throw new Error('找回的站位图任务与当前场次不一致。')
  return job
}
export function hasPendingBlockingSubmission(root: string, projectId: string, sceneId: string): boolean {
  const file = jobPath(root, sceneId)
  if (!fs.existsSync(file)) return false
  return Boolean(readJob(file, projectId, sceneId).attempt)
}
function signature(state: SceneBlockingSnapshot, slot: Slot, bindOpening = true): string {
  const record = state.record!
  const frame = record[slot]
  const colors = frame.actors.map((actor) => state.colors?.[actor.id] || '')
  return createHash('sha256')
    .update(
      JSON.stringify([
        record.source ?? null,
        frame.prompt,
        frame.description,
        frame.actors,
        frame.anchors,
        colors,
        slot === 'B' ? [record.movement, bindOpening && record.A.image?.mediaKey] : '',
      ]),
    )
    .digest('hex')
}
function needed(state: SceneBlockingSnapshot, slot: Slot, job: Job) {
  if (job.replace?.slot === slot) {
    const frame = state.record?.[slot]
    const current = frame?.image
    const draft = job.replace.draft
    if (job.attempt?.resultKey && current?.syncToCanvas && current.mediaKey === job.attempt.resultKey &&
        (!draft || frame?.prompt === draft.prompt && frame.description === draft.description)) return false
    if (draft && (frame?.promptOrigin !== 'local' || state.record?.revision !== draft.revision))
      throw new PlanChanged('本场提示词已更新，请重新查看后再生成。')
    if (draft?.colors) {
      const assigned = resolveBlockingColors(state.colors || {}, Object.keys(draft.colors))
      if (Object.entries(draft.colors).some(([id, color]) => assigned[id] !== color))
        throw new PlanChanged('角色配色已更新，请重新查看本场提示词。')
    }
    if (!current || current.mediaKey !== job.replace.mediaKey || !(slot === 'A' ? state.readyA : state.readyB))
      throw new PlanChanged('这张站位图已更新，请重新查看后再生成。')
    return true
  }
  return slot === 'A' ? !state.readyA : Boolean(state.record?.movement && !state.readyB)
}
function assertUsable(state: SceneBlockingSnapshot) {
  if (state.sourceIssue || !state.record) throw new Error(state.sourceIssue || '尚未找到本场站位提示词。')
}
class ProviderFailure extends Error {}
class PlanChanged extends Error {}

export class BlockingGenerationQueue {
  private readonly active = new Set<string>()
  private readonly waiting: Array<() => Promise<void>> = []
  private workers = 0
  usesProjectFolder(root: string): boolean {
    const prefix = path.join(root, '.oxlyc', 'scene-blocking-tasks') + path.sep
    return [...this.active].some(file => file.startsWith(prefix))
  }
  constructor(
    private provider: Provider,
    private changed: (job: BlockingGenerationJob) => void,
    private pollMs = 3000,
  ) {}
  private write(root: string, job: Job) {
    writeJsonFileAtomic(jobPath(root, job.sceneId), job)
    this.changed(view(job))
  }
  start(root: string, input: BlockingGenerationRequest): BlockingGenerationJob {
    const settings = settingsSchema.parse(input)
    const grant = key.parse(input.grantId)
    if (settings.replace && (settings.slots?.length !== 1 || settings.slots[0] !== settings.replace.slot))
      throw new Error('重新生成只支持当前选中的一张图片。')
    const file = jobPath(root, settings.sceneId)
    const prior = fs.existsSync(file) ? readJob(file, settings.projectId, settings.sceneId) : undefined
    if (prior && this.active.has(file)) return view(prior)
    if (prior?.attempt) {
      // An outstanding provider receipt always takes priority over a new model/selection.
      return this.enqueue(root, prior)
    }
    const job: Job = { ...settings, status: 'queued' }
    if (job.replace) {
      job.requestKey = createHash('sha256').update(grant).digest('hex')
      if (prior?.requestKey === job.requestKey) return view(prior)
      needed(this.provider.inspect(root, job), job.replace.slot, job)
    }
    return this.enqueue(root, job, grant)
  }
  list(root: string, projectId: string): BlockingGenerationJob[] {
    key.parse(projectId)
    const directory = resolveWorkspaceRelativePath(root, dir)
    if (!fs.existsSync(directory)) return []
    return fs
      .readdirSync(directory)
      .filter((name) => /^[a-f0-9]{64}\.json$/.test(name))
      .map((name) => {
        const file = resolveWorkspaceRelativePath(root, dir + '/' + name)
        const job = readJob(file, projectId)
        if (file !== jobPath(root, job.sceneId)) throw new Error('站位图任务记录与场次不一致。')
        if (!this.active.has(file) && ['queued', 'preparing', 'running'].includes(job.status))
          return this.enqueue(root, job)
        return view(job)
      })
  }
  recover(root: string, projectId: string, sceneId: string) {
    const file = jobPath(root, key.parse(sceneId))
    const job = readJob(file, key.parse(projectId), sceneId)
    return job.attempt && !this.active.has(file) ? this.enqueue(root, job) : view(job)
  }
  private enqueue(root: string, job: Job, grant?: string) {
    const file = jobPath(root, job.sceneId)
    this.active.add(file)
    delete job.error
    job.status = 'queued'
    this.write(root, job)
    this.waiting.push(async () => {
      try {
        await this.run(root, job, grant)
      } catch (error) {
        if (error instanceof ProviderFailure || error instanceof PlanChanged) delete job.attempt
        job.status = job.attempt ? 'recoverable' : 'failed'
        job.error = error instanceof Error ? error.message : String(error)
        this.write(root, job)
      } finally {
        this.active.delete(file)
      }
    })
    queueMicrotask(() => this.drain())
    return view(job)
  }
  private drain() {
    while (this.workers < 2 && this.waiting.length) {
      this.workers++
      void this.waiting.shift()!()
        .catch((e) => console.error('站位图任务保存失败', e))
        .finally(() => {
          this.workers--
          this.drain()
        })
    }
  }
  private async run(root: string, job: Job, grant?: string) {
    let state = this.provider.inspect(root, job)
    // Read exactly the submitted scene before recovery. Never rewrite a plan to accept an old image.
    if (
      !job.attempt &&
      grant &&
      !job.replace &&
      (!state.record?.A.prompt.trim() || (state.record.movement && !state.record.B.prompt.trim()) || state.sourceIssue || mayHaveMissedLocalMovement(state.record) ||
        (['A', 'B'] as const).some(slot => !state.record?.[slot].image && isLocalBlockingTemplate(state.record?.[slot])))
    ) {
      job.status = 'preparing'
      this.write(root, job)
      state = await this.provider.prepare(root, job.projectId, job.sceneId)
    }
    if (job.attempt && state.sourceIssue) throw new PlanChanged('本场剧本已修改，请核对新提示词后生成。')
    assertUsable(state)
    const slots = (['A', 'B'] as const).filter(
      (slot) => (!job.slots || job.slots.includes(slot)) && (slot === 'A' || Boolean(state.record?.movement)),
    )
    if (job.attempt && !slots.includes(job.attempt.slot)) throw new PlanChanged('本场走位已更改，请核对当前站位图。')
    const previewed = new Map(slots.map((slot) => [slot, signature(state, slot, false)]))
    for (const slot of slots) {
      if (grant && needed(state, slot, job)) await this.provider.validate(job, slot)
    }
    for (const slot of slots) {
      state = this.provider.inspect(root, job)
      assertUsable(state)
      if (!needed(state, slot, job)) {
        if (job.attempt?.slot === slot) delete job.attempt
        continue
      }
      if (job.attempt && job.attempt.slot !== slot) continue
      job.slot = slot
      if (signature(state, slot, false) !== previewed.get(slot))
        throw new PlanChanged('排队期间本场站位已更改，请确认新方案后生成。')
      const replacementDraft = job.replace?.slot === slot ? job.replace.draft : undefined
      const prompt = replacementDraft?.prompt ?? state.record![slot].prompt
      if (!prompt.trim()) throw new PlanChanged('本场缺少绘图提示词，请先补全提示词。')
      const reference = slot === 'B' && state.readyA ? state.record!.A.image : undefined
      if (slot === 'B' && !reference) throw new PlanChanged('请先完成开场图，走位后图会沿用它的机位和场景。')
      const expected = signature(state, slot)
      if (job.attempt && job.attempt.signature !== expected)
        throw new PlanChanged('本场站位或参考图已修改，请按新方案生成。')
      job.status = 'running'
      let result: TaskResult
      if (job.attempt) {
        this.write(root, job)
        result = await this.provider.query(job, job.attempt)
      } else {
        if (!grant) throw new Error('已恢复上次进度。请点击生成，继续尚未提交的图片。')
        job.attempt = { id: randomUUID(), slot, signature: expected }
        this.write(root, job)
        result = await this.provider.submit(job, job.attempt, blockingLineArtPrompt(prompt), reference?.url, grant)
      }
      const deadline = Date.now() + 10 * 60_000
      while (result.status === 'queued' || result.status === 'running') {
        if (Date.now() >= deadline) throw new Error('供应商仍在生成，可稍后取回原任务。')
        await new Promise((resolve) => setTimeout(resolve, this.pollMs))
        result = await this.provider.query(job, job.attempt)
      }
      if (isTaskQueryFailure(result)) throw new Error(result.error || '尚未取回原任务。')
      if (result.status === 'failed') throw new ProviderFailure(result.error || '图片模型报告生成失败。')
      const url = result.assets.find((asset) => asset.type === 'image' && asset.url)?.url
      if (!url) throw new Error('供应商未返回可用图片，请核对原任务。')
      const image = await this.provider.image(job, url)
      state = this.provider.inspect(root, job)
      if (!state.record || state.sourceIssue || signature(state, slot) !== expected)
        throw new PlanChanged('出图期间本场站位已更改，已保留当前方案。')
      if (needed(state, slot, job)) {
        if (job.replace) {
          job.attempt.resultKey = dramaImageKey(Buffer.from(image.slice(image.indexOf(',') + 1), 'base64'))
          this.write(root, job)
        }
        this.provider.save(root, {
          projectId: job.projectId,
          sceneId: job.sceneId,
          expectedRevision: state.record.revision,
          patch: replacementDraft ? { [slot]: { prompt: replacementDraft.prompt, description: replacementDraft.description, promptOrigin: 'local' } } : {},
          expectedColors: replacementDraft?.colors,
          images: { [slot]: image },
          syncToCanvas: true,
          ...(reference && { referenceImageKey: reference.mediaKey }),
        }, Object.keys(replacementDraft?.colors || {}))
      }
      delete job.attempt
      this.write(root, job)
    }
    job.status = 'complete'
    delete job.slot
    this.write(root, job)
  }
}
