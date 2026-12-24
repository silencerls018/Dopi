import { randomUUID } from 'node:crypto'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { isCanvasAssistantRole } from '../shared/canvasAssistant'
import type { CanvasTurnScope } from '../shared/nativeCanvas'
import { scriptRoutingSchema } from '../shared/scriptRouting'
import { projectIdFromUrl, watchCanvasProjectWindow } from './canvasProjectWindow'

const lifetimes = new WeakMap<WebContents, {
  turns: Map<string, { scope: CanvasTurnScope; expire: ReturnType<typeof setTimeout> }>
  unwatch: () => void
}>()

/** Reserve the submitter's scope before asynchronous model or attachment preparation. */
export function reserveCanvasTurn(event: IpcMainInvokeEvent, scope: CanvasTurnScope) {
  if (event.senderFrame?.parent) throw new Error('请在项目主窗口中使用画布助手。')
  const validId = (value: unknown) => typeof value === 'string' && value.trim() && value.length <= 200 && !value.includes('\0')
  if (!scope || !validId(scope.projectId)) throw new Error('项目编号无效，请从项目库重新打开原项目。')
  if (!validId(scope.canvasId)) throw new Error('画布编号无效，请重新打开原场次。')
  if (scope.operationCanvasId !== undefined && (!validId(scope.operationCanvasId) || scope.operationCanvasId === scope.canvasId ||
      scope.operationCanvasId.trim() !== scope.operationCanvasId || scope.scriptRouting !== undefined))
    throw new Error('无法确认之前的画布，消息未发送。请切换到目标画布后再试。')
  if (!validId(scope.threadId)) throw new Error('对话编号无效，请在原画布新建对话。')
  if (scope.scriptRouting !== undefined) scope = { ...scope, scriptRouting: scriptRoutingSchema.parse(scope.scriptRouting) }
  if (typeof scope.roleId !== 'string' || scope.roleId.length > 2048 || !isCanvasAssistantRole(scope.roleId))
    throw new Error('画布助手身份无效，请重新选择助手。')
  const sender = event.sender
  const projectId = projectIdFromUrl(sender.getURL())
  if (!projectId) throw new Error('窗口未关联项目，消息未发送。请从项目库重新打开原项目后重发。')
  if (projectId !== scope.projectId) throw new Error('当前项目与消息所属项目不一致，消息未发送。请回到原项目后重发。')
  let document = lifetimes.get(sender)
  if (!document) {
    const turns = new Map<string, { scope: CanvasTurnScope; expire: ReturnType<typeof setTimeout> }>()
    const unwatch = watchCanvasProjectWindow(sender, null, () => {
      for (const turn of turns.values()) clearTimeout(turn.expire)
      turns.clear()
      lifetimes.delete(sender)
      unwatch()
    })
    document = { turns, unwatch }
    lifetimes.set(sender, document)
  }
  if (document.turns.size >= 128) throw new Error('该窗口已有过多等待启动的画布任务')
  const token = randomUUID()
  const expire = setTimeout(() => forgetCanvasTurn(sender, token), 10 * 60_000)
  expire.unref()
  document.turns.set(token, { scope, expire })
  return token
}

function forgetCanvasTurn(sender: WebContents, token: string) {
  const document = lifetimes.get(sender)
  const turn = document?.turns.get(token)
  if (!turn || !document) return
  clearTimeout(turn.expire)
  document.turns.delete(token)
  if (!document.turns.size) {
    document.unwatch()
    lifetimes.delete(sender)
  }
}

export function acceptCanvasTurn(event: IpcMainInvokeEvent, scope: CanvasTurnScope, token: unknown, encodedThread = false) {
  if (event.senderFrame?.parent) throw new Error('会话只能由项目主窗口发起')
  if (token === undefined) {
    if (projectIdFromUrl(event.sender.getURL()) !== scope.projectId) throw new Error('会话只能操作当前窗口的项目')
    return
  }
  const saved = typeof token === 'string' ? lifetimes.get(event.sender)?.turns.get(token)?.scope : undefined
  if (!saved || typeof token !== 'string' || saved.projectId !== scope.projectId || saved.canvasId !== scope.canvasId ||
    saved.roleId !== scope.roleId || (encodedThread ? encodeURIComponent(saved.threadId).replace(/%/g, '_') : saved.threadId) !== scope.threadId) {
    throw new Error('画布任务的启动凭据无效，请在原对话中重新发送')
  }
  forgetCanvasTurn(event.sender, token)
  return {
    ...(saved.scriptRouting && { scriptRouting: saved.scriptRouting }),
    ...(saved.operationCanvasId && { operationCanvasId: saved.operationCanvasId }),
  }
}
