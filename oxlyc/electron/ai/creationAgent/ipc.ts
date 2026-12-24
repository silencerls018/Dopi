import { randomUUID } from 'node:crypto'
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import type { CreationAgentHandlers, CreationAgentRequest } from '../../shared/creationAgent'
import { assertProjectNotResetting } from '../../projects/projectResetGuard'
import { projectDirById } from '../../projects/repository'
import { projectIdFromUrl, watchCanvasProjectWindow } from '../canvasProjectWindow'
import { creationIpc, type CreationAgentEvent, type CreationAgentResponse, type CreationCapabilities } from './protocol'

function requestSource<T>(
  signal: AbortSignal, event: IpcMainInvokeEvent, ask: (nonce: string) => void,
): Promise<T> {
  signal.throwIfAborted()
  const nonce = randomUUID()
  const channel = creationIpc.reply(nonce)
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
      ipcMain.removeListener(channel, receive)
    }
    const cancel = () => { cleanup(); reject(new Error('已停止')) }
    const receive = (reply: IpcMainEvent, payload: { data?: T; error?: string }) => {
      if (reply.sender !== event.sender || reply.senderFrame !== event.sender.mainFrame) return
      cleanup()
      if (payload?.data) resolve(payload.data)
      else reject(new Error(payload?.error?.slice(0, 300) || '无法读取项目资料'))
    }
    const timer = setTimeout(() => { cleanup(); reject(new Error('读取项目资料超时，请重试')) }, 15_000)
    signal.addEventListener('abort', cancel, { once: true })
    ipcMain.on(channel, receive)
    try { ask(nonce) } catch (error) { cleanup(); reject(error) }
  })
}

export function registerCreationAgentIpc() {
  const active = new Map<string, AbortController>()
  ipcMain.handle(creationIpc.cancel, (event, id: string) => {
    if (event.senderFrame === event.sender.mainFrame && typeof id === 'string') active.get(event.sender.id + ':' + id)?.abort()
  })
  ipcMain.handle(creationIpc.run, async (
    event, request: CreationAgentRequest, capabilities: CreationCapabilities,
  ): Promise<CreationAgentResponse> => {
    const { sender } = event
    const { requestId, projectId } = request ?? {}
    const current = () => !sender.isDestroyed() && !!projectId && projectIdFromUrl(sender.getURL()) === projectId
    if (event.senderFrame !== sender.mainFrame || !current() || typeof requestId !== 'string' ||
      !/^[a-zA-Z0-9_.:-]{1,200}$/u.test(requestId)) return { ok: false, message: '请在当前项目中重新发送' }
    const key = sender.id + ':' + requestId
    if (active.has(key)) return { ok: false, message: '此消息正在处理' }
    const controller = new AbortController()
    const { signal } = controller
    active.set(key, controller)
    const unwatch = watchCanvasProjectWindow(sender, projectId, () => controller.abort())
    const check = () => {
      signal.throwIfAborted()
      if (!current()) throw new Error('当前项目已切换')
      assertProjectNotResetting(projectId)
    }
    const send = (payload: CreationAgentEvent) => {
      check()
      sender.send(creationIpc.event(requestId), payload)
    }
    const handlers: CreationAgentHandlers = {
      onDelta: text => send({ kind: 'delta', text }),
      onActivity: activity => send({ kind: 'activity', activity }),
      queryCanvas: capabilities?.canvas === true ? query =>
        requestSource(signal, event, nonce => send({ kind: 'canvas', nonce, query })) : undefined,
      readScene: capabilities?.scene === true ? code =>
        requestSource(signal, event, nonce => send({ kind: 'scene', nonce, code })) : undefined,
    }
    try {
      check()
      if (!projectDirById(projectId)) throw new Error('找不到当前项目，请重新打开项目')
      const { runCreationAgent } = await import('./run')
      check()
      const result = await runCreationAgent(request, handlers, signal)
      check()
      return { ok: true, result }
    } catch (error) {
      return { ok: false, message: signal.aborted ? '已停止' : error instanceof Error ? error.message : '创作对话失败' }
    } finally {
      active.delete(key)
      unwatch()
    }
  })
}
