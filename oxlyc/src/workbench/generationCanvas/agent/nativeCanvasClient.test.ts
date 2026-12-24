import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NativeCanvasBridge, NativeCanvasEvent, NativeCanvasRequest } from '../../../../electron/shared/nativeCanvas'
import { listNativeCanvasModels, sendNativeCanvasMessage } from './nativeCanvasClient'
import { dramaContinuationReceiptPrefix } from '../../../../electron/shared/dramaContinuation'

const state = vi.hoisted(() => ({ api: undefined as NativeCanvasBridge | undefined }))
vi.mock('../../../desktop/bridge', () => ({ getDesktopBridge: () => ({ nativeCanvas: state.api }) }))
afterEach(() => { state.api = undefined })
function fixture(start?: (input: NativeCanvasRequest) => Promise<{ sessionId: string }>) {
  let listener: ((event: NativeCanvasEvent) => void) | undefined
  const unsubscribe = vi.fn(() => { listener = undefined })
  const api: NativeCanvasBridge = { textCompatibility: vi.fn(), setTextCompatibility: vi.fn(), onTextCompatibilityChanged: vi.fn(),
    reserveTurn: vi.fn(), usage: vi.fn(),
    clientSetup: vi.fn(), onClientSetupChanged: vi.fn(), refreshClients: vi.fn(), installClient: vi.fn(),
    connectionStatus: vi.fn(), openDoubaoAccountSwitcher: vi.fn(), login: vi.fn(), models: vi.fn(), skills: vi.fn(), importSkill: vi.fn(), deleteSkill: vi.fn(), renameSkill: vi.fn(),
    start: vi.fn(start || (async input => ({ sessionId: input.requestId }))),
    cancel: vi.fn(async () => {}), approve: vi.fn(async () => {}), steer: vi.fn(async () => {}),
    onEvent: vi.fn((_id, callback) => { listener = callback; return unsubscribe }) }
  state.api = api
  return { api, unsubscribe, emit: (event: NativeCanvasEvent) => listener?.(event) }
}
const input = { projectId: 'p', canvasId: 'c', threadId: 't', message: '整理画布', model: 'available-model', skillIds: ['builtin:canvas-organize'] }
describe('native canvas stream client', () => {
  it('keeps the confirmed write separate from the original prompt request and snapshots its target', async () => {
    const f = fixture(), promptEdit = { nodeId: 'target', request: '总长加十秒' }
    const message = '直接填进去'
    const reply = sendNativeCanvasMessage({ ...input, message, promptEdit, selectedNodeIds: ['target'] })
    promptEdit.nodeId = 'other'
    expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining({ message, promptEdit: { nodeId: 'target', request: '总长加十秒' } }))
    f.emit({ type: 'result', result: { text: 'done' } })
    await reply
  })
  it('keeps the scene source separate from the command and skill selection', async () => {
    const f = fixture()
    const sceneReference = { projectId: 'p', code: '1-1', text: '1-1 测试原文' }
    const message = '给我写 1-1 的提示词'
    const result = sendNativeCanvasMessage({ ...input, message, sceneReference })
    expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining({ message, sceneReference, skillIds: input.skillIds }))
    f.emit({ type: 'result', result: { text: 'done' } }); await result
  })
  it('forwards a typed continuation receipt to native IPC on an ordinary turn', async () => {
    const f = fixture(), assetReference = dramaContinuationReceiptPrefix + JSON.stringify(['a'.repeat(64)])
    const result = sendNativeCanvasMessage({ ...input, message: '继续', assetReference })
    expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining({ assetReference }))
    f.emit({ type: 'result', result: { text: 'done' } }); await result
  })
  it('snapshots attachment IDs, URLs and node scope before awaiting IPC acceptance', async () => {
    let accept!: (value: { sessionId: string }) => void
    const f = fixture(() => new Promise(resolve => { accept = resolve }))
    const attachments = [{ id: 'attachment', url: 'oxlyc-local://asset/p/upload.sql', fileName: 'upload.sql', contentType: 'text/plain', kind: 'file' as const,
      source: { projectId: 'p', canvasId: 'c', nodeId: 'original' } }]
    const onAccepted = vi.fn()
    const result = sendNativeCanvasMessage({ ...input, attachments, onAccepted })
    attachments[0].source.nodeId = 'edited'; attachments[0].fileName = 'changed'; attachments.push({ ...attachments[0], id: 'later' })
    expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining({ attachments: [expect.objectContaining({ fileName: 'upload.sql', source: { projectId: 'p', canvasId: 'c', nodeId: 'original' } })] }))
    expect(onAccepted).not.toHaveBeenCalled()
    accept({ sessionId: 'accepted' }); await Promise.resolve()
    expect(onAccepted).toHaveBeenCalledOnce()
    f.emit({ type: 'result', result: { text: 'done' } }); await result
  })
  it('only exposes native steering while this exact request is active', async () => {
    const f = fixture(), onSteerReady = vi.fn()
    const reply = sendNativeCanvasMessage({ ...input, onSteerReady })
    expect(onSteerReady).not.toHaveBeenCalled()
    f.emit({ type: 'steer-availability', available: true })
    const steer = onSteerReady.mock.calls.at(-1)![0]
    await steer('queued-id', '用户的补充')
    expect(f.api.steer).toHaveBeenCalledWith(expect.any(String), 'queued-id', '用户的补充')
    expect(f.api.cancel).not.toHaveBeenCalled()
    expect(f.api.start).toHaveBeenCalledOnce()
    f.emit({ type: 'result', result: { text: '完成' } })
    await reply
    expect(onSteerReady).toHaveBeenLastCalledWith(null)
    await expect(steer('late-id', '迟到补充')).rejects.toThrow()
    expect(f.api.steer).toHaveBeenCalledOnce()
  })
  it('sends the interrupt mode only for an explicitly advertised stop-and-send action', async () => {
    const f = fixture(), onSteerReady = vi.fn()
    const reply = sendNativeCanvasMessage({ ...input, onSteerReady })
    f.emit({ type: 'steer-availability', available: true, mode: 'interrupt' })
    const [stopAndSend, mode] = onSteerReady.mock.calls.at(-1)!
    expect(mode).toBe('interrupt')
    await stopAndSend('queued-id', '请显示原图')
    expect(f.api.steer).toHaveBeenCalledWith(expect.any(String), 'queued-id', '请显示原图', 'interrupt')
    f.emit({ type: 'result', result: { text: '完成' } })
    await reply
  })
  it('forwards actual activity receipts only while its request is active', async () => {
    const f = fixture(), onCanvasActivity = vi.fn()
    let cancel!: () => void
    const reply = sendNativeCanvasMessage({ ...input, onCanvasActivity, onCancelReady: value => { cancel = value } })
    const activity = { id: 'call', toolName: 'oxlyc_add_nodes', label: '创建节点', status: 'running' as const }
    f.emit({ type: 'canvas-activity', activity })
    expect(onCanvasActivity).toHaveBeenCalledWith(activity)
    cancel()
    await reply
    f.emit({ type: 'canvas-activity', activity: { ...activity, status: 'done' } })
    expect(onCanvasActivity).toHaveBeenCalledOnce()
  })
  it('rejects multiple Skills before IPC, including repeated IDs', async () => {
    const f = fixture()
    for (const skillIds of [['one', 'two'], ['one', 'one']]) {
      await expect(sendNativeCanvasMessage({ ...input, skillIds })).rejects.toThrow('只能选择一个 Skill')
    }
    expect(f.api.start).not.toHaveBeenCalled()
    expect(f.api.onEvent).not.toHaveBeenCalled()
  })
  it('snapshots the one Skill and only consumes the selection after IPC accepts it', async () => {
    let acknowledge!: (value: { sessionId: string }) => void
    const f = fixture(() => new Promise(resolve => { acknowledge = resolve }))
    const onAccepted = vi.fn(), onSkillLoaded = vi.fn(), skillIds = ['selected']
    const reply = sendNativeCanvasMessage({ ...input, skillIds, onAccepted, onSkillLoaded })
    skillIds[0] = 'changed'
    expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining({ skillIds: ['selected'] }))
    expect(onAccepted).not.toHaveBeenCalled()
    f.emit({ type: 'skill-loaded', skillId: 'other' })
    expect(onSkillLoaded).not.toHaveBeenCalled()
    f.emit({ type: 'skill-loaded', skillId: 'selected' })
    expect(onSkillLoaded).toHaveBeenCalledWith('selected')
    acknowledge({ sessionId: 'accepted' })
    await Promise.resolve()
    expect(onAccepted).toHaveBeenCalledOnce()
    f.emit({ type: 'result', result: { text: '完成' } })
    await reply
  })
  it('preserves the selection when IPC rejects the send', async () => {
    fixture(async () => { throw new Error('模型已不可用') })
    const onAccepted = vi.fn(), onStartRejected = vi.fn()
    await expect(sendNativeCanvasMessage({ ...input, onAccepted, onStartRejected })).rejects.toThrow('模型已不可用')
    expect(onAccepted).not.toHaveBeenCalled()
    expect(onStartRejected).toHaveBeenCalledOnce()
  })
  it('does not treat a runtime failure before the start reply as an unaccepted message', async () => {
    let acknowledge!: (value: { sessionId: string }) => void
    const f = fixture(() => new Promise(resolve => { acknowledge = resolve }))
    const onAccepted = vi.fn(), onStartRejected = vi.fn()
    const reply = sendNativeCanvasMessage({ ...input, onAccepted, onStartRejected })
    f.emit({ type: 'error', message: '已接收，但运行失败' })
    await expect(reply).rejects.toThrow('运行失败')
    expect(onStartRejected).not.toHaveBeenCalled()
    acknowledge({ sessionId: 'accepted' })
    await Promise.resolve()
    expect(onAccepted).toHaveBeenCalledOnce()
  })
  it('routes model lookup and messages to the selected native agent', async () => {
    const f = fixture()
    await listNativeCanvasModels('workbuddy')
    expect(f.api.models).toHaveBeenCalledWith('workbuddy', false)
    await listNativeCanvasModels('workbuddy', true)
    expect(f.api.models).toHaveBeenLastCalledWith('workbuddy', true)
    const reply = sendNativeCanvasMessage({ ...input, agent: 'workbuddy', reasoningEffort: 'low', contextWindow: 600_000 })
    expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining({ agent: 'workbuddy', model: input.model, reasoningEffort: 'low', contextWindow: 600_000, skillIds: input.skillIds }))
    f.emit({ type: 'result', result: { text: 'WorkBuddy 完成' } })
    await expect(reply).resolves.toEqual({ text: 'WorkBuddy 完成' })
  })
  it('receives first tokens and a terminal result before start IPC resolves', async () => {
    const f = fixture(async value => {
      f.emit({ type: 'content-delta', delta: '完成' })
      f.emit({ type: 'result', result: { text: '完成' } })
      return { sessionId: value.requestId }
    })
    const onContent = vi.fn()
    const onAccepted = vi.fn()
    await expect(sendNativeCanvasMessage({ ...input, onContent, onAccepted })).resolves.toEqual({ text: '完成' })
    expect(onAccepted).toHaveBeenCalledOnce()
    expect(onContent).toHaveBeenCalledWith('完成', '完成')
    expect(f.unsubscribe).toHaveBeenCalledOnce()
    expect(f.api.start).toHaveBeenCalledWith(expect.objectContaining(input))
  })
  it('cancels during the start handshake, preserves partial output, and cancels backend once the ID returns', async () => {
    let acknowledge!: (value: { sessionId: string }) => void
    const f = fixture(() => new Promise(resolve => { acknowledge = resolve }))
    let cancel!: () => void
    const reply = sendNativeCanvasMessage({ ...input, onCancelReady: value => { cancel = value } })
    f.emit({ type: 'content-delta', delta: '部分内容' })
    cancel()
    await expect(reply).resolves.toEqual({ text: '部分内容' })
    expect(f.api.cancel).not.toHaveBeenCalled()
    acknowledge({ sessionId: 'unused' })
    await Promise.resolve()
    expect(f.api.cancel).toHaveBeenCalledOnce()
    expect(f.unsubscribe).toHaveBeenCalledOnce()
  })
  it('does not start a request cancelled synchronously on mount/unmount', async () => {
    const f = fixture()
    await expect(sendNativeCanvasMessage({ ...input, onCancelReady: cancel => cancel() })).resolves.toEqual({ text: '' })
    expect(f.api.start).not.toHaveBeenCalled()
  })
  it('denies approvals if no host UI exists and unsubscribes on failure', async () => {
    const f = fixture()
    const reply = sendNativeCanvasMessage(input)
    f.emit({ type: 'approval', approval: { id: 'approve', kind: 'command', description: '运行脚本' } })
    expect(f.api.approve).toHaveBeenCalledWith(expect.any(String), 'approve', false)
    f.emit({ type: 'error', message: '原生进程退出' })
    await expect(reply).rejects.toThrow('原生进程退出')
    expect(f.unsubscribe).toHaveBeenCalledOnce()
  })
})
