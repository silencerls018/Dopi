import { randomUUID } from 'node:crypto'
import type { PendingAssistantFile, PendingAssistantFileRequest, PendingAssistantFileResult } from '../../shared/assistantFiles'
import type { DraftScope } from './access'

type Saved = Extract<PendingAssistantFileResult, { status: 'saved' }>
type Draft = {
  file: PendingAssistantFile
  scope: DraftScope
  root: string
  save?: () => Saved
  saved?: Saved
  timer: NodeJS.Timeout
}

// A failed export has no disk path. Hold only validated, frozen output, never
// the whole scratch space, the model's code or a reusable file write grant.
const drafts = new Map<string, Draft>()
const lifetime = 60 * 60 * 1000
const maxBytes = 32 * 1024 * 1024
let heldBytes = 0

function discard(id: string) {
  const draft = drafts.get(id)
  if (!draft) return
  if (draft.save) heldBytes -= draft.file.bytes
  clearTimeout(draft.timer)
  drafts.delete(id)
}

export function clearPendingFiles(projectId: string) {
  for (const [id, draft] of drafts) if (draft.scope.projectId === projectId) discard(id)
}

export class PendingFileError extends Error {
  constructor(readonly file: PendingAssistantFile, readonly notice: string) {
    super(notice + ' 请提示用户在聊天草稿卡点击“保存到项目”。未生成可打开的文件，不要重试、编造路径或改写到资产库。')
  }
}

export function retainPendingFile(scope: DraftScope, root: string, fileName: string, bytes: number, save: () => Saved) {
  while (drafts.size && (drafts.size >= 64 || heldBytes + bytes > maxBytes)) discard(drafts.keys().next().value!)
  const id = randomUUID()
  const file = { id, projectId: scope.projectId, canvasId: scope.canvasId, fileName, bytes, expiresAt: Date.now() + lifetime }
  const timer = setTimeout(() => discard(id), lifetime)
  timer.unref()
  drafts.set(id, { file, scope, root, save, timer })
  heldBytes += bytes
  return file
}

export function currentPendingFile(id: string) {
  const draft = drafts.get(id)
  if (draft && draft.file.expiresAt <= Date.now()) discard(id)
  return drafts.get(id)?.file
}

export function markPendingFileSaved(id: string, saved: Saved) {
  const draft = drafts.get(id)
  if (!draft?.save) return
  heldBytes -= draft.file.bytes
  draft.save = undefined
  draft.saved = saved
}

// Never relay OS error strings, which can contain absolute paths or file content.
const safeSaveErrors = new Set([
  '项目所在磁盘的可用空间不足。', '当前项目的导出目录没有写入权限。',
  '无法保存文件，请检查当前项目导出目录的写入权限和可用空间。',
  '项目导出目录必须是普通文件夹，不能通过链接重定向。', '写入不完整，请检查可用空间。',
  '导出目录已更改，请重试。', '找不到当前项目目录。',
])

export function saveFailure(error: unknown) {
  const message = error instanceof Error ? error.message : error
  if (typeof message === 'string' && safeSaveErrors.has(message)) return message
}

/** Called only by the desktop bridge. Neither MCP nor the renderer can supply
 * bytes, choose an output directory, change the file name or access the draft. */
export function handlePendingFile(request: PendingAssistantFileRequest, root: string | null): PendingAssistantFileResult {
  if (!root || !request || typeof request.threadId !== 'string' ||
      (request.action !== 'check' && request.action !== 'save')) return { status: 'expired' }
  const file = currentPendingFile(request.id)
  const draft = drafts.get(request.id)
  if (!file || !draft || draft.root !== root || file.projectId !== request.projectId ||
      file.canvasId !== request.canvasId || file.fileName !== request.fileName) return { status: 'expired' }
  const thread = draft.scope.agent === 'hermes' ? encodeURIComponent(request.threadId).replace(/%/g, '_') : request.threadId
  if (thread !== draft.scope.threadId) return { status: 'expired' }
  if (draft.saved) return draft.saved
  if (request.action === 'check') return { status: 'pending' }
  if (!draft.save) return { status: 'expired' }
  try {
    const saved = draft.save()
    markPendingFileSaved(file.id, saved)
    return saved
  } catch (error) {
    return { status: 'error', message: saveFailure(error) ?? '未能保存草稿，请检查项目文件夹后重试。' }
  }
}
