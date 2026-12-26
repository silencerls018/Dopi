import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { createNamedProject, generateOnProject } from './core'
import { readProject, saveProject } from '../projects/repository'
import { createDiskGateway } from './gateway'
import { deliverSavedGeneration, readGenerationDelivery, saveGenerationDelivery } from './generationDeliveries'
import { generationTask } from './generationTask'
import { canvasChatReceipt } from './canvasChatReceipts'
import { beginCanvasAssistantTurn, resolveCanvasRequest, scopedCanvasParams } from './canvasAssistantScope'
import { dispatch } from './dispatcher'
import { generationTaskTool } from '../shared/generationTaskTool'

let root = ''
vi.mock('electron', () => ({ app: {
  getPath: (name: string) => path.join(root, name), getAppPath: () => process.cwd(),
} }))

beforeEach(() => {
  const tmp = path.resolve('.tmp')
  fs.mkdirSync(tmp, { recursive: true })
  root = fs.mkdtempSync(path.join(tmp, 'task-recovery-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(root, 'projects'))
})
afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

const finished = { vendor: 'fixture', result: { status: 'succeeded', id: 'provider-secret',
  assets: [{ type: 'image', url: 'oxlyc-local://hidden-1' }, { type: 'image', url: 'oxlyc-local://hidden-2' }] } }

async function accepted(interrupt = false) {
  const { id: projectId } = createNamedProject('恢复订单')
  const canvasId = 'original'
  const snapshot = { nodes: [], edges: [] }
  saveProject(projectId, { ...readProject(projectId)!, payload: { generationCanvas: snapshot, activeGenerationCanvasId: canvasId,
    generationCanvases: [canvasId, 'elsewhere'].map(id => ({ id, name: id, snapshot })) } })
  const gateway = createDiskGateway(projectId)
  const run = vi.fn(async () => ({ id: 'provider-secret', status: 'queued' }))
  const input = { projectId, vendor: 'fixture', modelKey: 'image', prompt: 'private-prompt', intent: 'image' as const }
  const response = await generateOnProject(input, gateway, run,
    interrupt ? async () => { throw new Error('temporary failure') } : undefined)
  const taskId = response.taskId!
  const fetchTaskResult = vi.fn(async () => finished)
  const scope = { projectId, canvasId, gateway, fetchTaskResult }
  const request = { taskId, nodeId: response.nodeId }
  const invoke = (action: string) => generationTask(scope, { action, ...request })
  return { projectId, canvasId, gateway, run, input, response, taskId, fetchTaskResult, scope, request, invoke }
}

it('projects a local task status without disclosing order data or enabling provider calls and delivery', async () => {
  const { projectId, gateway, request, run, fetchTaskResult, taskId } = await accepted(true)
  const status = (args: Record<string, unknown>) => dispatch('generation.status', { projectId, ...args },
    { runTask: run, fetchTaskResult, makeGateway: () => gateway })
  const before = await gateway.readDoc()
  const result = await status({ nodeId: request.nodeId, action: 'check' })
  expect(result).toMatchObject({ source: 'local', taskId, status: 'accepted' })
  expect(result).not.toHaveProperty('actions')
  expect(JSON.stringify(result)).not.toMatch(/private-prompt|provider-secret/)
  await expect(status({ taskId, nodeId: 'wrong' })).rejects.toThrow('当前画布')
  await expect(status({ taskId, action: 'deliver' })).resolves.toEqual(result)
  expect(await gateway.readDoc()).toEqual(before)
  expect(run).toHaveBeenCalledOnce()
  expect(fetchTaskResult).not.toHaveBeenCalled()
})

it('persists a disconnected ordinary order and separates free inspection, provider lookup and one durable delivery', async () => {
  const { projectId, gateway, run, input, response, taskId, fetchTaskResult, scope, request, invoke } = await accepted(true)
  expect(response).toMatchObject({ status: 'generation_unknown', delivery: { id: taskId } })
  expect((await gateway.readDoc()).nodes[0]).toMatchObject({ status: 'recoverable' })
  expect(readGenerationDelivery(projectId, taskId)).toMatchObject({ providerTask: { id: 'provider-secret', intent: 'image' } })
  const summary = await generationTask(scope, { action: 'status', nodeId: request.nodeId })
  expect(summary).toMatchObject({ taskId, status: 'accepted', actions: ['check'] })
  expect(await invoke('deliver')).toEqual(summary)
  expect(fetchTaskResult).not.toHaveBeenCalled()
  expect(await generateOnProject(input, gateway, run)).toMatchObject({ taskId })
  await expect(generateOnProject({ ...input, nodeId: request.nodeId, prompt: 'other' }, gateway, run)).rejects.toThrow('未取回')
  const checked = await invoke('check')
  expect(checked).toMatchObject({ status: 'delivery_pending', actions: ['deliver'], resultCount: 2 })
  expect(JSON.stringify([summary, checked])).not.toMatch(/provider-secret|private-prompt|oxlyc-local/)
  expect((await gateway.readDoc()).nodes[0].result).toBeUndefined()
  expect(await invoke('check')).toEqual(checked)
  const result = await invoke('deliver')
  expect(result).toMatchObject({ status: 'delivered', actions: [], resultIds: [taskId + '-1', taskId + '-2'] })
  expect(await invoke('deliver')).toEqual(result)
  expect(canvasChatReceipt(scope, 'generation.task', { action: 'deliver' }, result)).toMatchObject({
    status: 'done', resultIds: result.resultIds, references: [{ id: request.nodeId }] })
  const node = (await gateway.readDoc()).nodes[0]
  expect(node.result).toMatchObject({ id: taskId + '-1', taskId: 'provider-secret' })
  expect(node.history).toHaveLength(2)
  expect(fetchTaskResult).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ taskId: 'provider-secret', projectId,
    vendor: input.vendor, modelKey: input.modelKey, prompt: input.prompt, nodeId: request.nodeId }))
  expect(run).toHaveBeenCalledTimes(1)
})

it('refuses a different canvas, stale lease, altered parameters and an unreviewed recovery', async () => {
  const { projectId, scope, canvasId, request, gateway, fetchTaskResult, run } = await accepted()
  const action = 'deliver'
  const method = generationTaskTool.method
  const tool = generationTaskTool.build({ projectId, action, ...request })
  const ctx = { makeGateway: () => gateway, runTask: run, fetchTaskResult }
  expect(() => generationTaskTool.build({ ...request, action, vendor: 'wrong' })).toThrow()
  await expect(generationTask({ ...scope, canvasId: 'elsewhere' }, { action, ...request })).rejects.toThrow('当前画布')
  await expect(generationTask(scope, { action, ...request, nodeId: 'other' })).rejects.toThrow('目标节点')
  await expect(dispatch(method, tool, ctx)).rejects.toThrow('助手对话')
  const chat = { projectId, canvasId, message: '把原结果补交到原节点' }
  const close = beginCanvasAssistantTurn(chat)
  onTestFinished(close)
  const leased = (args: Record<string, unknown>) => scopedCanvasParams(chat, method, { ...args, canvasIntentCheck: true })
  const submit = leased(tool)
  await expect(dispatch(method, submit, ctx)).rejects.toThrow('核对')
  resolveCanvasRequest({ ...submit, userQuote: chat.message, target: '原节点', effects: ['edit'], nodeIds: [request.nodeId] })
  await expect(dispatch(method, leased({ ...tool, action: 'check' }), ctx)).resolves.toMatchObject({ status: 'delivery_pending' })
  await expect(dispatch(method, submit, ctx)).resolves.toMatchObject({ status: 'delivered' })
  close()
  await expect(dispatch(method, submit, ctx)).rejects.toThrow()
  expect(run).toHaveBeenCalledTimes(1)
})

it.each(['locked', 'new result', 'new run', 'changed prompt', 'deleted'])('preserves a %s target during delivery', async change => {
  const { invoke, gateway, fetchTaskResult } = await accepted()
  await invoke('check')
  const snapshot = await gateway.readDoc()
  const node = snapshot.nodes[0]
  if (change === 'locked') node.locked = true
  if (change === 'new result') node.result = { id: 'new' }
  if (change === 'new run') node.runs = [{ id: 'other' }]
  if (change === 'changed prompt') node.prompt = 'edited'
  if (change === 'deleted') snapshot.nodes = []
  await gateway.apply(snapshot)
  const before = await gateway.readDoc()
  expect(await invoke('deliver')).toMatchObject({ status: 'blocked', resultCount: 2 })
  expect(await gateway.readDoc()).toEqual(before)
  expect(fetchTaskResult).toHaveBeenCalledTimes(1)
})

it('does not deliver a mismatched task or duplicate a concurrent lookup', async () => {
  const { scope, invoke, fetchTaskResult, request } = await accepted()
  const wrong = await generationTask({ ...scope, fetchTaskResult: async () =>
    ({ result: { ...finished.result, id: 'other' } }) }, { action: 'check', ...request })
  expect(wrong).toMatchObject({ status: 'unknown', actions: ['check'], resultCount: 0 })
  const receipts = await Promise.all([invoke('check'), invoke('check')])
  expect(receipts.some(receipt => receipt.status === 'delivery_pending')).toBe(true)
  expect(fetchTaskResult).toHaveBeenCalledTimes(1)
})

it.each([false, true])('rechecks user edits at write time, including a retry through generate (transformed prompt: %s)', async transformed => {
  const { scope, request, invoke, gateway, run, input, projectId, taskId } = await accepted()
  await invoke('check')
  if (transformed) {
    const record = readGenerationDelivery(projectId, taskId)
    record.results[0].provenance!.prompt += ' provider-only suffix'
    saveGenerationDelivery(record)
  }
  const changed = { ...gateway, deliverGeneration: async (...args: Parameters<NonNullable<typeof gateway.deliverGeneration>>) => {
    const snapshot = await gateway.readDoc()
    snapshot.nodes[0].prompt = 'new prompt during delivery'
    await gateway.apply(snapshot)
    return gateway.deliverGeneration!(...args)
  } }
  const result = await generationTask({ ...scope, gateway: changed }, { action: 'deliver', ...request })
  expect(result).toMatchObject({ status: 'blocked', resultCount: 2 })
  const beforeRetry = await gateway.readDoc()
  expect(beforeRetry.nodes[0].prompt).toBe('new prompt during delivery')
  expect(beforeRetry.nodes[0].result).toBeUndefined()
  expect(await generateOnProject(input, gateway, run)).toMatchObject({ status: 'delivery_pending', taskId })
  expect(await gateway.readDoc()).toEqual(beforeRetry)
  expect(run).toHaveBeenCalledTimes(1)
  expect(readGenerationDelivery(projectId, taskId)).not.toHaveProperty('expectedPrompt')
})

it('does not expose a provider identifier stored as a result ID in a malformed legacy receipt', async () => {
  const { projectId, taskId, invoke } = await accepted()
  await invoke('check')
  const record = readGenerationDelivery(projectId, taskId)
  record.results[0].id = record.providerTask!.id
  saveGenerationDelivery(record)
  const summary = await invoke('status')
  expect(summary.resultIds).toEqual([taskId + '-2'])
  expect(JSON.stringify(summary)).not.toContain('provider-secret')
})

it('does not downgrade a successful receipt on a late failure from another host', async () => {
  const { projectId, taskId, invoke, gateway } = await accepted()
  await invoke('check')
  const pending = readGenerationDelivery(projectId, taskId)
  const late = { ...gateway, deliverGeneration: async () => {
    await invoke('deliver')
    throw new Error('late failure')
  } }
  await deliverSavedGeneration(pending, late)
  expect(readGenerationDelivery(projectId, taskId).status).toBe('delivered')
  expect((await gateway.readDoc()).nodes[0].status).toBe('success')
})

it('keeps temporary query failures distinct from a confirmed failed order', async () => {
  const { scope, request, invoke, run } = await accepted()
  const check = (raw: unknown) => generationTask({ ...scope,
    fetchTaskResult: async () => ({ result: { id: 'provider-secret', status: 'failed', raw } }) }, { action: 'check', ...request })
  expect(await check({ code: 'task_tracking_lost' })).toMatchObject({ status: 'unknown', actions: ['check'] })
  expect(await check({})).toMatchObject({ status: 'failed', actions: [] })
  expect(await invoke('deliver')).toMatchObject({ status: 'failed', resultCount: 0 })
  expect(run).toHaveBeenCalledTimes(1)
})

it('keeps original result IDs after a lost delivery acknowledgement and never restores deleted outputs', async () => {
  const { scope, request, invoke, gateway, run } = await accepted()
  await invoke('check')
  const broken = { ...gateway, deliverGeneration: async (...args: Parameters<NonNullable<typeof gateway.deliverGeneration>>) => {
    await gateway.deliverGeneration!(...args)
    throw new Error('ack lost')
  } }
  const first = await generationTask({ ...scope, gateway: broken }, { action: 'deliver', ...request })
  expect(first).toMatchObject({ status: 'delivery_pending', reason: 'delivery_unconfirmed' })
  expect(await invoke('deliver')).toMatchObject({ status: 'delivered', resultIds: first.resultIds })
  const snapshot = await gateway.readDoc()
  expect(snapshot.nodes[0].history).toHaveLength(2)
  await gateway.apply({ ...snapshot, nodes: [] })
  expect(await invoke('deliver')).toMatchObject({ status: 'previously_delivered', actions: [] })
  expect((await gateway.readDoc()).nodes).toHaveLength(0)
  expect(run).toHaveBeenCalledTimes(1)
})
