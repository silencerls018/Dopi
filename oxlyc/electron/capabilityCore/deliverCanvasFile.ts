import { createHash } from 'node:crypto'
import { isCanvasDeliveryFileName } from '../shared/assistantFiles'
import { canvasFileTool, type CanvasFileInput } from '../shared/canvasFileTool'
import { canvasFileTurn } from './canvasAssistantScope'
import { publishWorkspaceFile } from './workspace/deliveries'
import { canvasFileContent } from './canvasSubtitleDelivery'

type Receipt = ReturnType<typeof publishWorkspaceFile>
// A model retry or a transport replay in the same turn must not create extra copies.
const deliveries = new WeakMap<AbortSignal, Map<string, Promise<Receipt>>>()

async function save(params: Record<string, unknown>, input: CanvasFileInput, signal: AbortSignal) {
  const content = await canvasFileContent(params, input)
  const { projectDirById } = await import('../projects/repository')
  const root = projectDirById(String(params.projectId))
  if (!root) throw new Error('找不到当前项目目录。')
  return publishWorkspaceFile(signal, root, input.fileName, { content }, () => {
    signal.throwIfAborted()
    canvasFileTurn(params)
  })
}

export async function deliverCanvasFile(params: Record<string, unknown>) {
  const signal = canvasFileTurn(params)
  const { request } = canvasFileTool.build(params.request as Record<string, unknown>)
  if (!isCanvasDeliveryFileName(request.fileName)) throw new Error('请提供带扩展名的文件名，不要包含路径。')
  const key = createHash('sha256').update(JSON.stringify(request)).digest('hex')
  const turn = deliveries.get(signal) ?? new Map<string, Promise<Receipt>>()
  deliveries.set(signal, turn)
  const existing = turn.get(key)
  if (existing) return existing
  if (turn.size >= 8) throw new Error('每次请求最多交付 8 份文件。')
  const pending = save(params, request, signal)
  turn.set(key, pending)
  try { return await pending } catch (error) {
    turn.delete(key)
    throw error
  }
}
