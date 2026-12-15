import { randomUUID } from 'node:crypto'
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { isCanvasAssistantRole } from '../shared/canvasAssistant'
import type { CanvasTurnScope } from '../shared/nativeCanvas'
import { projectIdFromUrl, watchCanvasProjectWindow } from './canvasProjectWindow'

const lifetimes = new WeakMap<WebContents, {
  turns: Map<string, { scope: CanvasTurnScope; expire: ReturnType<typeof setTimeout> }>
  unwatch: () => void
}>()

/** Reserve the submitter's scope before asynchronous model or attachment preparation. */
export function reserveCanvasTurn(event: IpcMainInvokeEvent, scope: CanvasTurnScope) {
  if (event.senderFrame?.parent || !scope || ![scope.projectId, scope.canvasId, scope.threadId].every(value =>
    typeof value === 'string' && value.trim() && value.length <= 200 && !value.includes('\0')) ||
    typeof scope.roleId !== 'string' || scope.roleId.length > 2048 || !isCanvasAssistantRole(scope.roleId) ||
    projectIdFromUrl(event.sender.getURL()) !== scope.projectId) throw new Error('只能在当前项目中发起画布助手任务')
  const sender = event.sender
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
}
